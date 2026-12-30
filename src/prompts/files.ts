export const FILE_PROMPT = [
  'Read a file before editing it. edit.find must match exactly once.',
  'For long files, read specific line ranges with positive startLine and endLine values; continue from the line number in the read result.',
  'A ranged read marks the whole file as read. Edit matching is always checked against the entire file.',
  'create fails if the file exists. Edit and create changes are staged until Apply.',
  'Apply and Undo recheck paths and disk state. Never guess a path.',
].join('\n')
