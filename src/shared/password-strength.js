"use strict";

// The rule for a backup password (Settings > Backup & Help > Export Settings).
// The page uses it for live feedback; the main process checks it again, and that
// check is the one that counts. No capitals, digits or symbols are required
// (NIST SP 800-63B); what counts is length that isn't made of the obvious.
//
// Loaded as a script tag in the Settings window and required by the main process.

(function (root) {
  const MIN_LENGTH = 15;
  const MAX_LENGTH = 256;
  const MIN_EFFECTIVE = 12;
  const MIN_DIFFERENT = 8;

  const WORDS = [
    "password", "welcome", "admin", "letmein",
    "spring", "summer", "autumn", "fall", "winter",
    "january", "february", "march", "april", "may", "june", "july", "august",
    "september", "october", "november", "december",
    "freshservice", "connectwise", "msp++", "iloveyou", "qazwsx", "monkey", "dragon",
  ];
  const ROWS = ["abcdefghijklmnopqrstuvwxyz", "01234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm",
    "1q2w3e4r5t6y7u8i9o0p"];
  const SEQUENCES = ROWS.concat(ROWS.map((r) => Array.from(r).reverse().join("")));
  // Read as letters when looking for a word ("P@ssw0rd").
  const LETTERS = { "@": "a", "0": "o", "1": "i", "3": "e", "$": "s" };

  // How many characters at `i` count as one: a word from the list, a run of one
  // character (3+), a sequence or keyboard run (4+), a year, or a block (4+)
  // that was already used earlier in the password. 1 when none.
  function chunkLength(chars, plain, i) {
    let best = 1;
    for (const word of WORDS) {
      if (word.length <= best) continue;
      const slice = plain.slice(i, i + word.length).join("");
      const raw = chars.slice(i, i + word.length).join("");
      if (slice === word || raw === word) best = word.length;
    }
    let run = 1;
    while (chars[i + run] === chars[i]) run++;
    if (run >= 3 && run > best) best = run;
    for (const seq of SEQUENCES) {
      let at = seq.indexOf(chars[i]);
      while (at !== -1) {
        let n = 1;
        while (at + n < seq.length && chars[i + n] === seq[at + n]) n++;
        if (n >= 4 && n > best) best = n;
        at = seq.indexOf(chars[i], at + 1);
      }
    }
    const before = chars.slice(0, i).join("");
    let n = 4;
    while (i + n <= chars.length && before.includes(chars.slice(i, i + n).join(""))) n++;
    if (n - 1 >= 4 && n - 1 > best) best = n - 1;
    if (best < 4 && /^(19|20)\d\d$/.test(chars.slice(i, i + 4).join(""))) best = 4;
    return best;
  }

  function effectiveLength(password) {
    const chars = Array.from(String(password).normalize("NFC").toLowerCase());
    const plain = chars.map((c) => LETTERS[c] || c);
    let count = 0;
    for (let i = 0; i < chars.length; i += chunkLength(chars, plain, i)) count++;
    return count;
  }

  // { ok, message }: message names the first problem, or says it's accepted.
  function check(password) {
    const chars = Array.from(String(password || "").normalize("NFC"));
    const no = (message) => ({ ok: false, message });
    if (chars.length < MIN_LENGTH) {
      return no("Use at least " + MIN_LENGTH + " characters (" + chars.length + " so far). A few unrelated words work well.");
    }
    if (chars.length > MAX_LENGTH) return no("Use " + MAX_LENGTH + " characters or fewer.");
    if (effectiveLength(password) < MIN_EFFECTIVE) {
      return no("Too easy to guess: repeats, sequences, years and common words count as one character each.");
    }
    if (new Set(chars).size < MIN_DIFFERENT) return no("Use at least " + MIN_DIFFERENT + " different characters.");
    return { ok: true, message: "This password meets the rule." };
  }

  const api = { check, effectiveLength, MIN_LENGTH, MAX_LENGTH };
  root.PasswordStrength = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
