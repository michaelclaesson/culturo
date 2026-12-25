# Kulturbokslutet

Fin- och fulkultur, år för år: filmer, serier och böcker med betyg. Publik lista på `/`, redigering med lösenord på `/redigera`.

## Köra lokalt

Kräver Node 22 eller senare. Inga paket behöver installeras.

    cp .env.example .env   # sätt ADMIN_PASSWORD, minst 12 tecken
    npm run dev            # http://localhost:3000
    npm test

## Utseende

Kugghjulet på sidan låter alla välja ljust eller mörkt och stänga av titlarnas färg och storlek och visa svenska titlar först när de finns. Valen sparas i webbläsaren. Under "Sidans inställningar" på `/redigera` väljer du hur titlarna ser ut från början.

## Data

Allt ligger i `data/anno.json`. En kopia sparas i `data/backup` före varje import och före dagens första ändring (de 30 senaste behålls).
`data/` och `.env` ligger inte i git.

Posters ligger i `data/posters`, med förteckningen i `data/posters.json`. **Hela `data/` kan kopieras till en annan maskin** (stoppa appen först), då följer listor, ändringar, årsval och bilder med utan att något hämtas igen.

Bilder till film och serier kommer från TMDB (`TMDB_TOKEN` i `.env`) och hämtas om efter 150 dagar, eftersom TMDB tillåter lagring i högst sex månader. Bokomslag kommer från Open Library. Egna val av bild ligger kvar.

Exportfilerna läses i webbläsaren och kan läsas in hur många gånger som helst. Egna ändringar och borttagningar ligger kvar.

- **Letterboxd**: zip-filen. Dagboksposter får datumet då filmen sågs. Övriga filmer får datumet då de markerades eller betygsattes och visas som "Osäkert datum". Förs filmen in i dagboken senare följer dina egna ändringar med till dagboksposten.
- **Goodreads**: csv-filen, bara hyllan "read". Saknas läsdatum används datumet då boken lades till, också som "Osäkert datum".
- **Trakt**: zip- eller json-filer. En rad per serie och år. En säsong räknas till året då den sågs klart. Filmer hoppas över.

**Svenska boktitlar**: markera böckerna på `/redigera` och välj "Hämta svensk titel". Titeln hämtas från Libris när originaltiteln stämmer exakt. Övriga skrivs in under Redigera. Titlar som redan är ifyllda skrivs aldrig över.

## Container

    docker compose up -d --build   # 127.0.0.1:18090

Containern använder `./data` och kör som användare 1000, som måste få skriva där.

Bakom nginx behövs `proxy_set_header X-Forwarded-Proto https;` (för säker kaka) och `client_max_body_size 16m;` (för import).
