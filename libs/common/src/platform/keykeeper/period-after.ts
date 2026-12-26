/**
 * Keykeeper: the period of a sentence that ends in `text`, such as a company's
 * name: none if the text ends the sentence itself ("Harbor Print Co.").
 */
export function periodAfter(text: string): "." | "" {
  return /[.!?]$/.test(text) ? "" : ".";
}
