// Used both by the server and in the browser.
// {name} in a text is replaced with a value. If n is passed, the right form is chosen, such as "bulk.count.one" or "bulk.count.other".
export function translator(messages, code) {
  const rules = new Intl.PluralRules(code);
  return (key, params = {}) => {
    const text = ('n' in params ? messages[`${key}.${rules.select(params.n)}`] ?? messages[`${key}.other`] : null) ?? messages[key] ?? key;
    return text.replace(/\{(\w+)\}/g, (all, k) => Object.hasOwn(params, k) ? String(params[k]) : all);
  };
}

// An error shown to the person using the site. The text is looked up in the language file only when it is shown.
export class Problem extends Error {
  constructor(key, params) {
    super(key);
    this.key = key;
    this.params = params;
  }
}
