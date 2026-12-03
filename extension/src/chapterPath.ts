// Copyright (c) 2026 David Such
//
// This software is released under the MIT License.
// https://opensource.org/licenses/MIT

/** Which files the extension analyses, and why it skips the near misses. */

export const CHAPTER = /[\\/]manuscript[\\/]chapter_(\d+)\.html$/;
const IN_MANUSCRIPT = /[\\/]manuscript[\\/]([^\\/]+)$/;
const MARKUP = /\.(x?html?)$/i;

export function isChapterPath(fsPath: string): boolean {
  return CHAPTER.test(fsPath);
}

/**
 * Explain why a markup file in a manuscript folder is not analysed, or return
 * undefined when the file is a chapter or is not a manuscript file at all.
 */
export function skipReason(fsPath: string): string | undefined {
  if (isChapterPath(fsPath)) return undefined;
  const match = IN_MANUSCRIPT.exec(fsPath);
  if (!match || !MARKUP.test(match[1])) return undefined;
  return `${match[1]} is not analysed: chapter files must be named chapter_N.html, where N is a number`;
}
