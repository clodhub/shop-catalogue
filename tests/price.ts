// A stand-in for money's parseMoney (components never import each other): a number with the currency's sign or code beside it,
// with "." or "," before two decimals and before groups of three. Every call is recorded with its currency.
const SIGNS: Record<string, string[]> = { EUR: ["€", "EUR"], GBP: ["£", "GBP"], CHF: ["CHF"] };

export type PriceCalls = Array<{ text: string; currency: string }>;

export function priceReader(calls: PriceCalls = []) {
  return (text: string, currency: string): number | null => {
    calls.push({ text, currency });
    for (const sign of SIGNS[currency] ?? []) {
      const escaped = sign.replace(/[$]/g, "\\$&");
      const number = "(\\d{1,3}(?:[.,]\\d{3})+|\\d+)(?:[.,](\\d{2}))?";
      const match = new RegExp(`${escaped}\\s*${number}(?![\\d])|(?<![\\d.,])${number}\\s*${escaped}`).exec(text);
      if (match) {
        const whole = (match[1] ?? match[3]).replace(/[.,]/g, "");
        const cents = match[2] ?? match[4] ?? "00";
        const minus = text[match.index - 1] === "-" || (match[1] === undefined && text[match.index - 1] === "-");
        return (minus ? -1 : 1) * (Number(whole) * 100 + Number(cents));
      }
    }
    return null;
  };
}
