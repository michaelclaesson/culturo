// Används både av servern och i webbläsaren.
// {namn} i en text byts mot ett värde. Skickas n med väljs rätt form, till exempel "bulk.count.one" eller "bulk.count.other".
export function translator(messages, code) {
  const rules = new Intl.PluralRules(code);
  return (key, params = {}) => {
    const text = ('n' in params ? messages[`${key}.${rules.select(params.n)}`] ?? messages[`${key}.other`] : null) ?? messages[key] ?? key;
    return text.replace(/\{(\w+)\}/g, (all, k) => Object.hasOwn(params, k) ? String(params[k]) : all);
  };
}

// Ett fel som visas för den som använder sidan. Texten slås upp i språkfilen först när det visas.
export class Problem extends Error {
  constructor(key, params) {
    super(key);
    this.key = key;
    this.params = params;
  }
}
