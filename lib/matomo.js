// Statistik är av tills båda värdena finns i .env. Halva eller felaktiga inställningar stoppar starten.
export function readMatomo({ MATOMO_URL, MATOMO_SITE_ID }) {
  const address = MATOMO_URL?.trim(), site = MATOMO_SITE_ID?.trim();
  if (!address && !site) return null;
  if (!address || !site) throw new Error('Fyll i både MATOMO_URL och MATOMO_SITE_ID i .env, eller ingen av dem.');
  if (!/^[1-9]\d*$/.test(site)) throw new Error('MATOMO_SITE_ID måste vara ett nummer.');
  const u = URL.canParse(address) ? new URL(address) : null;
  if (!u || !/^https?:$/.test(u.protocol) || u.search || u.hash || u.username) throw new Error('MATOMO_URL måste vara en adress som https://matomo.example.com/');
  return { url: u.href.replace(/\/*$/, '/'), origin: u.origin, host: u.host, site };
}
