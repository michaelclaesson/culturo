# Culturo

A small self-hosted site for the films, series and books you have finished, year by year, with ratings. Import from Letterboxd, Goodreads and Trakt, edit what you like, and share the list.

- `/` is the public list.
- `/edit` is where you log in and edit.

Everyone runs their own instance with their own data. There are no accounts, no database and no npm dependencies. The interface is in Swedish.

## Get started

You need [Node 22 or later](https://nodejs.org/), or Docker (see [Run with Docker](#run-with-docker)).

1. Clone this repository and open its folder.
2. Create your settings file:

       cp .env.example .env

3. Open `.env` and fill it in:

   | Variable | Required | What it does |
   |---|---|---|
   | `ADMIN_PASSWORD` | Yes | The password for `/edit`, at least 12 characters. Changing it logs everyone out. |
   | `TMDB_TOKEN` | No | Fetches posters for films and series. Create a free account at [themoviedb.org](https://www.themoviedb.org/) and copy the API Read Access Token from the API section of your account settings. |
   | `MATOMO_URL`, `MATOMO_SITE_ID` | No | Turns on visitor statistics, see [Visitor statistics](#visitor-statistics). |
   | `PORT` | No | The port when running with Node, 3000 by default. |

4. Start it:

       npm start

5. Open http://localhost:3000/edit, log in and choose **Importera data** (import data).

## Import your lists

Files are read in your browser. You can import the same source as often as you like: your own edits and deletions are kept.

| Source | Where to export | File | What is imported |
|---|---|---|---|
| Letterboxd | Settings → Data → Export your data | The whole zip | Diary entries get the date you watched the film. Other films get the date you marked or rated them, flagged as uncertain. |
| Goodreads | My Books → Import and export → Export library | The csv | The "read" shelf. Without a read date, the date added is used and flagged as uncertain. |
| Trakt | Data export in your Trakt settings | The zip or json files | Series only, one entry per series and year. A season counts towards the year you finished it. |

You can also add entries by hand with **Lägg till**.

Entries flagged as uncertain are found under **Visa → Osäkert datum**. The date decides which year an entry belongs to. Entries without a date are only visible to you.

### Roadmap

Planned, but not supported yet:

- **IMDb**: films and series from your ratings. The dates will be flagged as uncertain, since IMDb exports the date you rated a title, not the date you watched it.
- **StoryGraph**: books you have read.
- **Films from Trakt**: only series are imported today.
- **Duplicate check between sources**: needed for the above, so that a film in both Letterboxd and IMDb is only listed once.

## Make it yours

Log in at `/edit` and open **Sidans inställningar** (site settings). The settings are split into three tabs: **Namn och utseende** (name and look), **Titlar** (titles) and **År** (years).

| Setting | In the interface | Default |
|---|---|---|
| Site name | Sidans namn | Culturo |
| Show the name next to the logo | Visa namnet bredvid logotypen | On |
| Your own logo | Egen logotyp | The book icon |
| Tagline | Underrubrik | None |
| Theme | Tema: Neutralt or Rosa | Neutralt |
| Colour titles by type | Färga titlarna efter typ | On |
| Larger titles for higher ratings | Större titlar ju högre betyg | On |
| Swedish titles when available | Svenska titlar när de finns | Off |
| Year shown first | Visa först | Latest |
| Years visitors can see | År som går att välja | All |

These settings are saved in `data/`, which is outside git, so updating the code never overwrites them.

Visitors can pick light or dark mode and change how titles look with the cog on the page. Their choices are saved in their own browser.

### Use your own logo

Under **Sidans inställningar → Egen logotyp**, choose a PNG, SVG, WebP or JPEG. Pick one that is visible in both light and dark mode, preferably with a transparent background. It is saved as a PNG in `data/brand`.

If the name is already part of your logo, turn off **Visa namnet bredvid logotypen**. The name is still used in the browser tab, link previews and by screen readers.

A roughly square logo also becomes the browser tab icon. With a wide logo, the tab keeps the theme's icon. The home screen icon on phones always comes from the theme.

### Add your own theme

This means changing the code. In the examples below the theme is called `forest`.

1. In `lib/brand.js`, add a line to `PALETTES` with the page's top colour in light and dark mode:

   ```js
   forest: { light: '#CFE3D4', dark: '#17191D' },
   ```

2. In `public/style.css`, copy the `:root[data-palette=rosa]` block, rename it to `:root[data-palette=forest]` and change the colours. The two values in `light-dark()` are light and dark mode. `--shell` must be the same colours as in step 1.
3. Add the icons `public/icons/forest.svg` and `public/icons/forest.png` (180 × 180 pixels).
4. In `public/index.html`, add `<option value="forest">Forest</option>` next to the other themes.
5. Run `npm test`. It checks that no part is missing.

## Visitor statistics

Culturo can count visits with your own [Matomo](https://matomo.org/). Add the address and the site ID to `.env`, then restart:

    MATOMO_URL=https://matomo.example.com/
    MATOMO_SITE_ID=1

With Docker, run `docker compose up -d` to load the new values.

Visitors are then asked to accept or decline, and can see what is stored in their browser. Nothing is loaded from or sent to Matomo unless they accept. They can change their mind with the cog on the page, and Matomo's cookies are removed if they do. Visits to `/edit` are never counted.

If you leave the values empty, there are no statistics and no question.

## Run with Docker

Fill in `.env` as above, then:

    docker compose up -d --build

The site runs on http://127.0.0.1:18090. Change the port in `compose.yaml`. Data is stored in `./data`, and the container runs as user 1000, which must be allowed to write there.

### Behind nginx

Use HTTPS, and add these to the `location` that proxies to the site:

    proxy_set_header X-Forwarded-Proto https;   # marks the login cookie as secure
    client_max_body_size 16m;                   # leaves room for large imports

## Your data

Everything is in `data/`:

| Path | Contents |
|---|---|
| `data/anno.json` | Your lists, edits and site settings |
| `data/backup` | Copies saved before each import or restore, and before the first change of the day. The latest 30 are kept. |
| `data/brand` | Your logo, if you have added one |
| `data/posters`, `data/posters.json` | Downloaded images and their index |

### Back up

`data/backup` protects against mistakes, but not against a broken disk. Keep a copy on another machine too.

**Everything:** run this on your own computer, with your server's address and the path to the Culturo folder there:

    ssh user@server 'tar -cz -C ~/culturo data .env' > ~/culturo-$(date +%F).tar.gz

If Culturo runs on the computer you are using, run this in its folder and then copy the file to another machine or drive:

    tar -czf ~/culturo-$(date +%F).tar.gz data .env

The file contains your password and TMDB token in plain text, so keep it private.

**From the site:** open **Säkerhetskopia** (backup) on `/edit` and choose **Hämta kopia**. The file also contains your logo and which images you have chosen. Images you added with your own links are included if you leave **Ta med bilder från egna länkar** ticked. The rest are downloaded again when you restore.

### Restore or move to another machine

1. Clone this repository on the new machine. If Culturo is already running there, stop it first.
2. Copy the backup file to your home folder there, then unpack it from the Culturo folder. Use the date in your file name. This overwrites existing files with the same names:

       tar -xzf ~/culturo-2026-12-25.tar.gz

3. Start Culturo as usual, with `npm start` or `docker compose up -d --build`.

To restore a file from **Hämta kopia**, open **Säkerhetskopia** on `/edit` and choose the file. It replaces the lists and settings. What you had before is saved in `data/backup`, and those files can be restored the same way.

Neither `data/` nor `.env` is tracked by git. Keep it that way.

## Images and Swedish titles

- Film and series posters come from TMDB. They are fetched again after 150 days, because TMDB allows images to be stored for at most six months.
- Book covers come from Open Library.
- You can choose another image for any entry under **Redigera → Byt bild**.
- To look up Swedish book titles, select books on `/edit` and choose **Hämta svensk titel**. Titles come from Libris and are only filled in when the original title matches exactly. Titles you have already filled in are never overwritten.

## Development

    npm run dev   # restarts when files change
    npm test

The server is `server.js` and `lib/`, and the page is `public/`. There is no build step.

## Credits

This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB. Keep that notice on the site if you use a TMDB token.

The typeface is Familjen Grotesk, under the [SIL Open Font License](public/fonts/OFL.txt). Icons are from [Lucide](https://lucide.dev/), under the ISC license.

## License

[MIT](LICENSE). The typeface and the icons have their own licenses, see above.
