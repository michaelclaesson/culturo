// Verktygets eget namn. Varje instans kan sätta ett annat under "Sidans inställningar".
export const TOOL = 'Culturo';

// Webbläsarens ram får samma färg som sidans topp (--shell i style.css).
// Ett nytt tema behöver en rad här, ett färgblock i style.css, två ikoner i public/icons och ett val i index.html.
export const PALETTES = {
  neutral: { light: '#DDE2E8', dark: '#17191D' },
  rosa: { light: '#F6AFC7', dark: '#17191D' },
};

const escape = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

// Fylls i på servern, så att fel namn eller färg aldrig hinner synas.
export function fillPage(html, { siteName, tagline, palette, logo, showName }, matomo = null) {
  const key = Object.hasOwn(PALETTES, palette) ? palette : 'neutral';
  const intro = tagline ? tagline.replace(/([^.!?])$/, '$1.') + ' ' : '';
  const values = {
    nameClass: showName === false ? 'sr' : '',
    // En bred logotyp blir oläslig som ikon, då behålls temats.
    icon: logo && logo.width / logo.height < 1.5 && logo.height / logo.width < 1.5 ? `/brand/${logo.file}` : `/icons/${key}.svg`,
    tool: TOOL, name: siteName || TOOL, tagline: tagline || '', palette: key,
    description: `${intro}Filmer, serier och böcker med betyg.`,
    shellLight: PALETTES[key].light, shellDark: PALETTES[key].dark,
    matomoUrl: matomo?.url ?? '', matomoSite: matomo?.site ?? '', matomoHost: matomo?.host ?? '',
  };
  if (logo) html = html.replace(/<!--logo-->[\s\S]*?<!--\/logo-->/, () => `<img src="/brand/${logo.file}" width="${logo.width}" height="${logo.height}" alt="">`);
  if (!matomo) html = html.replace(/<!--matomo-->[\s\S]*?<!--\/matomo-->\n?/g, '');
  return html.replace(/\{\{(\w+)\}\}/g, (_, k) => escape(values[k]));
}
