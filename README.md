# Kulturbokslutet

Fin- och fulkultur, år för år: filmer, serier och böcker med betyg. Publik lista på `/`, redigering med lösenord på `/redigera`.

## Köra lokalt

Kräver Node 22 eller senare. Inga paket behöver installeras.

    cp .env.example .env   # sätt ADMIN_PASSWORD, minst 12 tecken
    npm run dev            # http://localhost:3000
    npm test

## Data

Allt ligger i `data/anno.json`. En kopia sparas i `data/backup` före varje import och före dagens första ändring (de 30 senaste behålls).
`data/` och `.env` ligger inte i git.

Exportfilerna läses i webbläsaren och kan läsas in hur många gånger som helst. Egna ändringar och borttagningar ligger kvar.

- **Letterboxd**: zip-filen. Dagboksposter får datumet då filmen sågs. Övriga filmer får datumet då de markerades eller betygsattes och visas som "Osäkert datum".
- **Goodreads**: csv-filen, bara hyllan "read". Saknas läsdatum används datumet då boken lades till, också som "Osäkert datum".
- **Trakt**: zip- eller json-filer. En rad per serie och år. En säsong räknas till året då den sågs klart. Filmer hoppas över.

## Container

    docker compose up -d --build   # 127.0.0.1:18090

Bakom nginx behövs `proxy_set_header X-Forwarded-Proto https;` (för säker kaka) och `client_max_body_size 16m;` (för import).
