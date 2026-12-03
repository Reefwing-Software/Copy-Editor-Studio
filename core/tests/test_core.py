import io
import json
from pathlib import Path

import pytest

from copyeditor_core import analyse_source, parse_chapter, prose_word_count, visible_word_count
from copyeditor_core.analysis import Config
from copyeditor_core.cli import main
from copyeditor_core.readability import syllables
from copyeditor_core.rpc import handle, serve

FIXTURE = Path(__file__).parent / "fixtures" / "chapter_sample.html"
SOURCE = FIXTURE.read_text(encoding="utf-8")


def reference_visible_word_count(source: str) -> int:
    """Verbatim copy of tools/validate_repo.py in the Source Code repository."""
    import re
    from html.parser import HTMLParser

    class VisibleTextParser(HTMLParser):
        def __init__(self):
            super().__init__()
            self.parts = []
            self.hidden_depth = 0

        def handle_starttag(self, tag, attrs):
            if tag in {"head", "script", "style"}:
                self.hidden_depth += 1

        def handle_endtag(self, tag):
            if tag in {"head", "script", "style"} and self.hidden_depth:
                self.hidden_depth -= 1

        def handle_data(self, data):
            if not self.hidden_depth:
                self.parts.append(data)

    parser = VisibleTextParser()
    parser.feed(source)
    return len(re.findall(r"\b[\w]+(?:['’][\w]+)*\b", " ".join(parser.parts)))


def test_block_kinds_follow_manuscript_vocabulary():
    kinds = [b.kind for b in parse_chapter(SOURCE)]
    assert kinds == [
        "heading", "epigraph", "narration", "dialogue", "narration",
        "spell", "console", "scene_break", "narration", "narration",
    ]


def test_thought_and_emphasis_spans():
    blocks = parse_chapter(SOURCE)
    thought = blocks[4]
    span = next(s for s in thought.spans if s.kind == "thought")
    assert thought.text[span.start:span.end] == "Of course it isn't."
    dialogue = blocks[3]
    assert any(s.kind == "emphasis" for s in dialogue.spans)


def test_console_text_is_unescaped():
    console = parse_chapter(SOURCE)[6]
    assert "⟩ invoke Lantern" in console.text
    assert "100 -> 96" in console.text


def test_visible_count_matches_validator_exactly():
    assert visible_word_count(SOURCE) == reference_visible_word_count(SOURCE)


def test_prose_count_excludes_console_heading_and_epigraph():
    assert 0 < prose_word_count(SOURCE) < visible_word_count(SOURCE)
    assert prose_word_count("<p>One two three.</p><div class='box'><p>four five</p></div>") == 3


def test_positions_map_back_to_source_lines():
    lines = SOURCE.splitlines()
    report = analyse_source(SOURCE)
    for issue in report["issues"]:
        start = issue["range"]["start"]
        source_line = lines[start["line"] - 1]
        word = issue["excerpt"].split()[0]
        assert word in source_line, (issue, source_line)


def test_rules_fire_on_fixture():
    counts = analyse_source(SOURCE)["issueCounts"]
    assert counts["em-dash"] == 1
    assert counts["long-sentence"] == 2
    assert counts["ai-phrase"] >= 1
    assert counts["passive"] >= 1
    assert counts["adverb"] >= 1


def test_em_dash_position():
    issue = next(i for i in analyse_source(SOURCE)["issues"] if i["rule"] == "em-dash")
    line = SOURCE.splitlines()[issue["range"]["start"]["line"] - 1]
    assert line[issue["range"]["start"]["column"] - 1] == "\u2014"


def test_config_disables_rules_and_edits_phrases():
    config = Config.from_dict({
        "rules": {"adverb": False, "passive": False},
        "longSentenceWords": 100,
        "aiPhrases": {"ignore": ["important to note that", "it's important to note", "important to note"],
                      "extra": ["the corridor ran on"]},
    })
    report = analyse_source(SOURCE, config)
    rules = {i["rule"] for i in report["issues"]}
    assert "adverb" not in rules and "passive" not in rules and "long-sentence" not in rules
    phrases = [i["excerpt"].lower() for i in report["issues"] if i["rule"] == "ai-phrase"]
    assert "the corridor ran on" in phrases
    assert not any("important to note" in p for p in phrases)


def test_band_status():
    assert analyse_source(SOURCE, band="opener")["band"]["status"] == "under"
    with pytest.raises(ValueError):
        analyse_source(SOURCE, band="novella")


def test_syllables():
    assert syllables("cat") == 1
    assert syllables("lantern") == 2
    assert syllables("table") == 2
    assert syllables("make") == 1


def test_rpc_round_trip():
    requests = [
        {"jsonrpc": "2.0", "id": 1, "method": "ping"},
        {"jsonrpc": "2.0", "id": 2, "method": "count", "params": {"source": SOURCE}},
        {"jsonrpc": "2.0", "id": 3, "method": "analyseFile", "params": {"path": str(FIXTURE), "band": "opener"}},
        {"jsonrpc": "2.0", "id": 4, "method": "nope"},
        {"jsonrpc": "2.0", "method": "ping"},
        {"jsonrpc": "2.0", "id": 5, "method": "shutdown"},
        {"jsonrpc": "2.0", "id": 6, "method": "ping"},
    ]
    stdin = io.StringIO("\n".join(json.dumps(r) for r in requests) + "\n")
    stdout = io.StringIO()
    serve(stdin, stdout)
    responses = [json.loads(l) for l in stdout.getvalue().splitlines()]
    assert [r["id"] for r in responses] == [1, 2, 3, 4, 5]
    assert responses[0]["result"] == "pong"
    assert responses[1]["result"]["visible"] == visible_word_count(SOURCE)
    assert responses[2]["result"]["band"]["name"] == "opener"
    assert responses[3]["error"]["code"] == -32601


def test_rpc_errors():
    response, _ = handle("not json")
    assert response["error"]["code"] == -32700
    response, _ = handle(json.dumps({"jsonrpc": "2.0", "id": 1, "method": "count"}))
    assert response["error"]["code"] == -32602


def test_cli_lint_fails_on_em_dash(capsys):
    assert main(["lint", str(FIXTURE)]) == 1
    assert "[em-dash]" in capsys.readouterr().out


def test_cli_count(capsys):
    assert main(["count", str(FIXTURE)]) == 0
    assert str(visible_word_count(SOURCE)) in capsys.readouterr().out


def test_unwrapped_text_is_reported_at_its_position():
    source = (
        '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>T</title></head>\n'
        '<body><section epub:type="chapter">\n'
        '<p>Wrapped text.</p>\n'
        '  The goblin was struck by the arrow.\n'
        '<div class="box"><p>[Status]</p></div>\n'
        '</section></body></html>\n'
    )
    issues = [i for i in analyse_source(source)["issues"] if i["rule"] == "unwrapped-text"]
    assert len(issues) == 1
    issue = issues[0]
    assert issue["severity"] == "warning"
    assert issue["range"]["start"] == {"line": 4, "column": 3}
    assert issue["excerpt"] == "The goblin was struck by the arrow."
    assert analyse_source(source)["counts"]["prose"] == 2


def test_fixture_has_no_unwrapped_text():
    assert "unwrapped-text" not in analyse_source(SOURCE)["issueCounts"]


def test_unwrapped_text_rule_can_be_disabled():
    source = "<html><body><section>Loose words.</section></body></html>"
    config = Config.from_dict({"rules": {"unwrapped-text": False}})
    assert analyse_source(source, config)["issues"] == []
