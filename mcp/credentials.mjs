// Scan before output limits are applied. Never include a match in errors or logs.
const indicators=[
  /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/i,
  /(?:gh[pousr]_|github_pat_|AIza|nvapi-|\bsk-|\bglpat-|\bxox[baprs]-)[\w-]{8,}/i,
  /(?:AKIA|ASIA)[A-Z0-9]{16}/,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/,
  /:\/\/[^\s/@:]+:[^\s/@]+@/,
  /\bBearer\s+[\w.+/=-]{4,}/i,
  /\b(?:password|passphrase|secret|api[_ -]?key|token)\s+is\s+\S{12,}/i,
  /--(?:password|token|api-key|client-secret)\s+\S/i,
  /\b(?:cookie|set-cookie)\s*:\s*[^\s=;]+=\S/i,
  /\bAuthorization["'`*]*\s*[:=]\s*\S/i,
  /(?:password|passwd|passphrase|credential(?:s|[_ -]?key)?|secret|api[_ -]?key|token|private[_ -]?key|access[_ -]?key|auth[_ -]?key)["'`*]*\s*(?::|=|\|)[\s"'`*]*[^\s"'`*|,;}]/i,
  /(?:password|secret|api[_ -]?key|token)\s+(?:is\s+)?["'`][^"'\n`]+["'`]/i
];

export function containsCredential(value){
  return indicators.some(pattern=>pattern.test(value));
}
