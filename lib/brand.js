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
export function fillPage(html, { siteName, tagline, palette }) {
  const key = Object.hasOwn(PALETTES, palette) ? palette : 'neutral';
  const intro = tagline ? tagline.replace(/([^.!?])$/, '$1.') + ' ' : '';
  const values = {
    tool: TOOL, name: siteName || TOOL, tagline: tagline || '', palette: key,
    description: `${intro}Filmer, serier och böcker med betyg.`,
    shellLight: PALETTES[key].light, shellDark: PALETTES[key].dark,
  };
  return html.replace(/\{\{(\w+)\}\}/g, (_, k) => escape(values[k]));
}
