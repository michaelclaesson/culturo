# Culturo

A small self-hosted site for the films, series, books and games you have finished, year by year, with ratings. Import from Letterboxd, Goodreads, Trakt and HowLongToBeat, edit what you like, and share the list.

- `/` is the public list.
- `/edit` is where you edit. Choose **Manage** under the cog to log in. Without logging in, `/edit` answers 403. A login lasts 90 days. Choose **Tools → Log out all devices** if you have lost one.

Everyone runs their own instance with their own data. There are no accounts, no database and no npm dependencies. The interface is in English or Swedish, and you can [add other languages](#languages).

## Get started

You need [Node 24](https://nodejs.org/), or Docker (see [Run with Docker](#run-with-docker)).

1. Clone this repository and open its folder.
2. Create your settings file:

       cp .env.example .env
       chmod 600 .env

   The second line keeps other users of the computer from reading your password and keys.

3. Open `.env` and fill it in:

   | Variable | Required | What it does |
   |---|---|---|
   | `ADMIN_PASSWORD` | Yes | The password for `/edit`, at least 12 characters. Changing it logs everyone out. |
   | `TMDB_TOKEN` | No | Search for films and series when you add them, and get posters and links to TMDB and IMDb. Create a free account at [themoviedb.org](https://www.themoviedb.org/) and copy the API Read Access Token from the API section of your account settings. |
   | `GOOGLE_BOOKS_KEY` | No | Adds matches from Google Books when you search for books, see [Google Books](#google-books). |
   | `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET` | No | Search for games when you add them, and get covers, release years and developers from IGDB, see [Games and IGDB](#games-and-igdb). |
   | `AUTO_FETCH` | No | Set to `false` to stop images, links and details from being looked up by themselves, see [What is fetched, and when](#what-is-fetched-and-when). On by default. |
   | `CONVERT_TMDB_IMAGES` | No | Set to `true` to also make small WebP images of posters from TMDB, which saves data for visitors. Recommended, and on in `.env.example`, but read [Small images](#small-images) first. Off if the line is missing. |
   | `MATOMO_URL`, `MATOMO_SITE_ID` | No | Turns on visitor statistics, see [Visitor statistics](#visitor-statistics). |
   | `PORT` | No | The port when running with Node, 3000 by default. |

4. Start it:

       npm start

5. Open http://localhost:3000, choose **Manage** under the cog, log in and choose **Tools → Import data**.

## Import your lists

Files are read in your browser. You can import the same source as often as you like: your own edits and deletions are kept.

| Source | Where to export | File | What is imported |
|---|---|---|---|
| Letterboxd | Settings → Data → Export your data | The whole zip | Diary entries get the date you watched the film. Other films get the date you marked or rated them, flagged as uncertain. |
| Goodreads | My Books → Import and export → Export library | The csv | The "read" shelf. Without a read date, the date added is used and flagged as uncertain. |
| Trakt | Data export in your Trakt settings | The zip or json files | Series only, one entry per series and year. A season counts towards the year you finished it. |
| HowLongToBeat | Export your games | The csv | Games marked as completed, with platform, rating and your own playing time. Backlog, games in progress and retired games are skipped. Without a completion date, the entry has no date. |


Reviews from Letterboxd, Goodreads and HowLongToBeat are imported as [comments](#comments). Private notes from Goodreads are not.

Entries flagged as uncertain are found under **Show → Uncertain date**. The date decides which year an entry belongs to. Entries without a date are only visible to you.

Some details about HowLongToBeat:

- Ratings are converted from 0–100 to 0–5, in quarter steps. 0 means no rating.
- If a game has several playing times, such as main story and completionist, the longest is used. They are never added together. The time under Progress is not used, since it is a running count and not the time it took to finish.
- The file has no id for each game, so an entry is recognised by its title and platform. If you change either on HowLongToBeat, the game is imported as a new entry. The same game twice on the same platform is numbered in the order you added them.
- Review notes become [comments](#comments).

### Add by hand

You don't need any of these services. Choose **Add**, pick film, series, book or game, and search. Choose a match to get the title, year, director, creator, author or developer, image and links filled in. Then set the date, rating and season, and save.

- The search starts by itself when you stop typing.
- Films and series are searched for on TMDB and need a `TMDB_TOKEN`. If many share a title, add the year, such as `Coma 2019`.
- Books are searched for in Open Library and Libris, by title, author or ISBN. No key is needed. The Swedish title is filled in when Libris links it to the original.
- Games are searched for on IGDB and need [keys from Twitch](#games-and-igdb). You can add a platform and your playing time yourself.
- Details that are uncertain are left empty, such as the year when a source only knows a later translation.
- You are told if the work is already in the list, but can add it again.
- **Fill in yourself** always works, also when nothing is found or a source is down.

An entry you add from a match on TMDB keeps the image and links of that match. If you picked the wrong one, untick **Get image and links from the chosen match on TMDB** under **Edit**.

#### Google Books

Google Books is optional and off by default. To turn it on, enable the Books API in the [Google Cloud console](https://console.cloud.google.com/apis/library/books.googleapis.com), create an API key restricted to that API, add it to `.env` as `GOOGLE_BOOKS_KEY` and restart. The key stays on the server. Your daily quota is shown in the console.

Google's [branding rules](https://developers.google.com/books/branding) and [terms](https://developers.google.com/terms) decide how the matches are shown. They are listed on their own with Google's logo and a link to each book, in Google's order, and are not merged with the other sources. Covers from Google are only shown in the search and never saved. The cover for your list comes from Open Library, if it has one. The year of a Google match is that of the edition, so it is shown but not filled in.

#### Games and IGDB

Games work without any keys: you can import them and fill them in yourself. With keys from Twitch, which owns [IGDB](https://www.igdb.com/), you can also search for games, and covers, release years, developers and links are looked up in the background.

1. Create a Twitch account and turn on two-factor authentication. Twitch requires it.
2. Register an application in the [Twitch developer console](https://dev.twitch.tv/console/apps). Use `https://localhost` as the OAuth redirect URL. It is required but never used. Set the client type to **Confidential**.
3. Choose **New Secret**, and add the client ID and the secret to `.env` as `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET`.
4. Restart.

The keys stay on the server. IGDB is [free for non-commercial use](https://api-docs.igdb.com/#account-creation). It asks commercial partners for visible credit, and Culturo always gives it under **About the site and sources**.

An imported game only gets a cover when the name matches exactly and the platform does not contradict it. If several games share the name, such as an original and its remake, it gets none unless one fits the platform better or is clearly better known. Choose the right one yourself under **Edit → Choose game or image**. The year, developer and link then come along with the cover, but never replace what you have filled in yourself. Untick **Also get the year, developer and link** to change only the image.

### Links to TMDB and IMDb

With a `TMDB_TOKEN`, films and series get links to TMDB and IMDb under the title. They are looked up in the background. For imported entries, a link is only added when title and year match, so some entries may lack one. To search again, select the entries in `/edit` and choose **Get links**. If the wrong film or series was found, choose the right one under **Edit → Choose film or image** or **Choose series or image**.

### Year in review

Each year with at least three titles has a summary above the list. It starts closed, showing the number of five-star ratings and the average, and opens with a click. Inside is the top rated titles, how the ratings are spread, the busiest month, how many of each type compared to the year before, time watched, pages read and hours played, the longest titles, and names that come back. Every rewatch and season counts in the number of ratings, while the top rated titles are shown once each. Choose a type to see the summary for that type alone. Hidden entries and entries with an uncertain date are not counted, so the numbers can be lower than those in the filter. When you are logged in, the summary tells you how many were left out. To leave the summary out, turn off **Site settings → Years → Show the year in review**.

Running times, directors and creators come from TMDB and page counts from Open Library. They are looked up in the background. A page count is the median of the editions of a book. A series only counts with the seasons you have noted, such as `Season 2`. If something is unknown, the summary shows how many titles the total is based on. To get everything again, choose **Tools → Refetch data** and pick a year and a type. What you have filled in yourself is kept.

### What is fetched, and when

Culturo looks up what your entries lack: images, links, running times, directors, page counts and details about games. This happens when the server starts, once a day, and when you add, import or change something. The first time, or after a large import, it can take several minutes. Everything is saved in `data/`, so a work is not looked up again until its details are old. Your list in `anno.json` is not changed by this.

To decide for yourself, set `AUTO_FETCH=false` in `.env` and restart. Then nothing is fetched until you ask for it:

- An entry you add, or choose another match for, still gets its image and details.
- **Tools → Refetch data** gets details for the year and type you choose, and images that are missing. Use it after an import.
- TMDB only allows its images and details to be stored for six months. With automatic fetching they are renewed in time. Without it, that is up to you.

The requests are spaced out to respect each service, also when you search or refetch:

| Service | At most | The service's own limit |
|---|---|---|
| TMDB | 20 per second | [About 40 per second](https://developer.themoviedb.org/docs/rate-limiting) |
| Open Library | Just under 1 per second | [1 per second](https://openlibrary.org/developers/api) |
| IGDB | Just under 4 per second | [4 per second](https://api-docs.igdb.com/#rate-limits) |

If one of these answers that there are too many requests, all requests to it wait for as long as it asks, up to a minute. After several errors in a row, the background stops and tries again after ten minutes. Libris and Google Books are only asked when you search, add a book or choose **Get Swedish title**.

### Share a year

Choose a year and then the share icon next to the cog to copy a link to it, or to open the share menu on a phone. Services such as Messenger and Slack then show the year, how many titles of each type it has, and an image with six of its top rated posters. A link to the whole list shows the name of the site instead. Hidden entries and years are never included.

The images are drawn by your browser while `/edit` is open, a few seconds after a change, and saved in `data/share`. After an update or a restore, open `/edit` once to make them. Until then, links are shown with the theme's icon. A service may keep an image it has already fetched, so a link you shared earlier can show an older one.

The services need the full address of the site. Behind a proxy, it must pass on the host name, see [Behind nginx](#behind-nginx).

### Comments

Write a comment or review of any length under **Edit**. Reviews are also imported from Letterboxd, Goodreads and HowLongToBeat. What you change yourself is kept when you import again. To find them, choose **Show → With a comment**.

Only you can see comments, on `/edit`, until you turn on **Site settings → Comments → Show comments to visitors**. This applies to all comments, also imported ones.

### Roadmap

Planned, but not supported yet:

- **IMDb**: films and series from your ratings. The dates will be flagged as uncertain, since IMDb exports the date you rated a title, not the date you watched it.
- **StoryGraph**: books you have read.
- **Films from Trakt**: only series are imported today.
- **Duplicate check between sources**: needed for the above, so that a film in both Letterboxd and IMDb is only listed once.
- **More sources for games**: import from Grouvee. Backloggd may follow, if it offers an export. Approximate playing times from IGDB, for games without a time of your own.

## Make it yours

Log in with **Manage** under the cog at the top right of the page, or go to `/edit`, and open **Tools → Site settings**.

| Setting | Tab | Default |
|---|---|---|
| Site name | Name and look | Culturo |
| Tagline | Name and look | None |
| Theme: Neutral or Pink | Name and look | Neutral |
| Language | Name and look | English |
| Your own logo | Name and look | The book icon |
| Show the name next to the logo | Name and look | On |
| Show the link for managing the site (`/edit` always works) | Name and look | On |
| Sorting (the order shown first) | List | Highest rating first |
| Show covers in the list | List | On |
| Colour titles by type | List | On |
| Larger titles for higher ratings | List | Off |
| Compact list (when larger titles are off) | List | Off |
| Swedish titles when available | List | Off |
| Category order, for visitors | List | Films, series, books, games |
| Show the year in review | Years | On |
| Show first (the year shown first) | Years | Latest year |
| Years to choose from | Years | All |
| Show comments to visitors | Comments | Off |

These settings are saved in `data/`, which is outside git, so updating the code never overwrites them.

Visitors can pick light or dark mode, choose another language, turn off the covers and change how titles look with the cog on the page. Their choices are saved in their own browser.

### Use your own logo

Under **Site settings → Your own logo**, choose a PNG, SVG, WebP or JPEG. Pick one that is visible in both light and dark mode, preferably with a transparent background. It is saved as a PNG in `data/brand`.

If the name is already part of your logo, turn off **Show the name next to the logo**. The name is still used in the browser tab, link previews and by screen readers.

A roughly square logo also becomes the browser tab icon. With a wide logo, the tab keeps the theme's icon. The home screen icon on phones always comes from the theme.

### Languages

Choose the language under **Site settings → Language**. Visitors can switch to another for themselves with the cog. English and Swedish are included.

To add a language, copy `lang/en.json` to `data/lang/`, name it after the language code, such as `de.json` or `pt-BR.json`, and translate the texts. Set `language` at the top to the name shown in the menu. Reload `/edit` and the language can be chosen, without a restart.

- Keep words in braces, such as `{title}`. They are replaced with a value.
- Texts you leave out are shown in English.
- Some texts have one form for each number, ending in `.one` and `.other`. Languages with more forms can add them, such as `.few` and `.many`.
- To change single texts in an included language, create a file with the same name, such as `data/lang/en.json`, with only those texts.

Files in `data/lang` are kept when you update. If you want to share a translation, add it to `lang/` instead and run `npm test`, which checks that nothing is missing.

### Add your own theme

This means changing the code. In the examples below the theme is called `forest`.

1. In `lib/brand.js`, add a line to `PALETTES` with the page's top colour in light and dark mode:

   ```js
   forest: { light: '#CFE3D4', dark: '#17191D' },
   ```

2. In `public/style.css`, copy the `:root[data-palette=pink]` block, rename it to `:root[data-palette=forest]` and change the colours. The two values in `light-dark()` are light and dark mode. `--shell` must be the same colours as in step 1.
3. Add the icons `public/icons/forest.svg` and `public/icons/forest.png` (180 × 180 pixels).
4. In `public/index.html`, add `<option value="forest">Forest</option>` next to the other themes.
5. Run `npm test`. It checks that no part is missing.

## Visitor statistics

Culturo can count visits with your own [Matomo](https://matomo.org/). Add the address and the site ID to `.env`, then restart:

    MATOMO_URL=https://matomo.example.com/
    MATOMO_SITE_ID=1

With Docker, run `docker compose up -d` to load the new values.

Visitors are then asked to accept or decline, and can see what is stored in their browser. Nothing is loaded from or sent to Matomo unless they accept. They can change their mind with the cog on the page, and Matomo's cookies are removed if they do. Visits to `/edit` are never counted.

Besides page views and outgoing links, choices of year, category and sort order and searches are sent as events in the category `List`, with the actions `year`, `type`, `sort` and `search`. The value of a search is the number of matches.

If you leave the values empty, there are no statistics and no question.

## Run with Docker

Fill in `.env` as above, then:

    docker compose up -d --build

The site runs on http://127.0.0.1:18090. Change the port in `compose.yaml`. Data is stored in `./data`, and the container runs as user 1000, which must be allowed to write there.

### Behind nginx

Use HTTPS, and add these to the `location` that proxies to the site:

    proxy_set_header Host $host;                # gives shared links the right address
    proxy_set_header X-Forwarded-Proto https;   # marks the login cookie as secure
    client_max_body_size 16m;                   # leaves room for large imports

Limit how often each visitor can try to log in. Culturo pauses all logins for a minute after ten wrong passwords, so without this a stranger could keep you out. Put this outside `server`:

    limit_req_zone $binary_remote_addr zone=culturo_login:1m rate=6r/m;

and this inside it, with the same three lines as above and the same `proxy_pass` as your other `location`:

    location = /api/login {
        limit_req zone=culturo_login burst=3 nodelay;
        limit_req_status 429;
        proxy_pass http://127.0.0.1:18090;
    }

If Cloudflare is in front of nginx, all visitors seem to have its address and share one limit. Put this inside `server` too, with a line for each of its [address ranges](https://www.cloudflare.com/ips/), both IPv4 and IPv6. They change now and then.

    set_real_ip_from 173.245.48.0/20;           # and the rest of the ranges
    real_ip_header CF-Connecting-IP;

Only list addresses that belong to the proxy, or anyone could pretend to be someone else. Then check the configuration and load it:

    sudo nginx -t && sudo systemctl reload nginx

### Keep it updated

Run this now and then, also when Culturo itself has not changed. It gets security updates for Node and the system it runs on. A restart alone does not.

    docker compose build --pull && docker compose up -d

## Your data

Everything is in `data/`:

| Path | Contents |
|---|---|
| `data/anno.json` | Your lists, edits and site settings |
| `data/backup` | Copies saved before each import or restore, and before the first change of the day. The latest 30 are kept. |
| `data/brand` | Your logo, if you have added one |
| `data/lang` | Your own translations, if you have added any |
| `data/posters`, `data/posters.json` | Downloaded images and their index |
| `data/posters-small` | Small WebP images made from those in `data/posters`. Made again if removed |
| `data/sessions.json`, `data/secret` | The devices you are logged in on. Remove `sessions.json` and restart to log everyone out. |
| `data/share` | Images for shared links. Made again when you open `/edit` |
| `data/details.json` | Running times, directors and page counts. Fetched again if removed |

### Back up

`data/backup` protects against mistakes, but not against a broken disk. Keep a copy on another machine too.

**Everything:** run this on your own computer, with your server's address and the path to the Culturo folder there:

    ssh user@server 'tar -cz -C ~/culturo --exclude=data/posters-small data .env' > ~/culturo-$(date +%F).tar.gz

If Culturo runs on the computer you are using, run this in its folder and then copy the file to another machine or drive:

    tar -czf ~/culturo-$(date +%F).tar.gz --exclude=data/posters-small data .env

The small images are left out, since they are made again by themselves.

The file contains your password and API keys in plain text, so keep it private.

**From the site:** open **Backup** on `/edit` and choose **Download backup**. The file also contains your logo and which images you have chosen. Images you added with your own links are included if you leave **Include images from your own links** ticked. The rest are downloaded again when you restore.

### Restore or move to another machine

1. Clone this repository on the new machine. If Culturo is already running there, stop it first.
2. Copy the backup file to your home folder there, then unpack it from the Culturo folder. Use the date in your file name. This overwrites existing files with the same names:

       tar -xzf ~/culturo-2026-12-25.tar.gz

3. Start Culturo as usual, with `npm start` or `docker compose up -d --build`.

To restore such a file, open **Backup** on `/edit` and choose the file. It replaces the lists and settings. What you had before is saved in `data/backup`, and those files can be restored the same way.

Neither `data/` nor `.env` is tracked by git. Keep it that way.

## Images and Swedish titles

- Film and series posters come from TMDB. They are fetched again after 150 days, because TMDB allows images to be stored for at most six months. If one cannot be fetched again, the old one is kept and a new attempt is made after a week. Choose another image if it is gone for good.
- Book covers come from Open Library, also for books found in Libris or Google Books.
- Game covers come from IGDB. They are saved on your server, so visitors never load anything from IGDB.
- You can choose another image for any entry under **Edit**, with the button next to the current image.
- To look up Swedish book titles, select books on `/edit` and choose **Get Swedish title**. Titles come from Libris and are only filled in when the original title matches exactly. Titles you have already filled in are never overwritten. The settings for Swedish titles are only shown when the site is in Swedish or the list already has Swedish titles.

### Small images

The list shows covers at most 90 pixels high. Culturo makes WebP images of at most 300 × 450 pixels for it (height × width), which is enough for the sharpest phones. This happens in the background, one image at a time, and nothing is downloaded for it. The originals are kept, and are used for the images of shared links. Images are never enlarged. The original is shown until the small image is ready, and also if it cannot be made or would not be smaller.

This needs the program `cwebp`. It is included in the Docker image. Without Docker, install it with `brew install webp` or `apt install webp` and restart. Everything works without it, but the images are larger.

With `cwebp`, new images are also downloaded in a larger size, so that there is room for larger covers later. Posters from TMDB you already have are replaced when they are fetched again after 150 days, and only if you have turned on `CONVERT_TMDB_IMAGES`. Covers of books and games you already have stay as they are. A poster from TMDB then takes about 60 KB instead of 17, so 2,000 of them take about 115 MB.

#### Posters from TMDB

`CONVERT_TMDB_IMAGES` in `.env` decides whether this is also done with posters from TMDB. It is `true` in `.env.example`, which is recommended, since most covers usually come from there. If the line is missing, as in an installation from before the setting existed, they are not converted.

The [terms for its API](https://www.themoviedb.org/api-terms-of-use) say that you must not "make derivatives" of its content. They do not say whether a smaller copy in another format is one, and we have not found an answer from TMDB. You decide for your own site. The posters keep their proportions, and the downloaded originals are kept unchanged.

To turn it off, set `CONVERT_TMDB_IMAGES=false` and restart, with Docker by `docker compose up -d`. The small images of TMDB's posters are then removed, and the originals are shown.

## Development

    npm run dev   # restarts when files change
    npm test
    npm run test:browser   # the most important steps in a real browser, needs Chrome

The server is `server.js` and `lib/`, the page is `public/` and the texts are in `lang/`. There is no build step.

## Credits

This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB. Keep that notice on the site if you use a TMDB token.

Covers and details about games come from [IGDB.com](https://www.igdb.com/).

The typeface is Familjen Grotesk, under the [SIL Open Font License](public/fonts/OFL.txt). Icons are from [Lucide](https://lucide.dev/), under the ISC license.

## License

[MIT](LICENSE). The typeface and the icons have their own licenses, see above.
