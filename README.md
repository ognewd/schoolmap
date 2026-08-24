# School Commute Comparator

Sammenligner rejsetid med offentlig transport fra hver elevs adresse til skolens **nuværende**
adresse og til en **ny, mulig** adresse. Bruges til at vurdere kandidatadresser, når skolen
skal flytte.

**Ingenting gemmes nogen steder.** Elevlisten uploades gennem browseren hver gang du bruger
sitet, og både den nuværende og den nye adresse indtastes i felterne på siden. Der ligger ingen
elevdata i dette repository, på GitHub Pages eller på proxy-serveren — kun de to serverless
endpoints, som videresender adresser/koordinater til Googles API og sender svaret direkte
tilbage uden at gemme det (Vercels egen infrastruktur kan dog kortvarigt logge requests, se
"Om privatliv" nedenfor).

**400 m-reglen:** Hvis en gå-strækning i en transportrute er længere end 400 m (fx et langt
stykke til nærmeste station), regnes den strækning på cykel i stedet. Hvis der slet ikke findes
nogen transportrute, regnes hele turen på cykel.

## Arkitektur

- `docs/` — statisk frontend, hostes på **GitHub Pages** (ingen build-step). Elevlisten
  (.xlsx) parses direkte i browseren med et vendoret SheetJS-build (`docs/vendor/`) — filen
  forlader aldrig din maskine.
- `api/` — to serverless-funktioner (`geocode`, `directions`), hostes på **Vercel**. De
  gemmer den rigtige Google-nøgle server-side, så den aldrig ligger i klientkoden, og de
  logger ikke selv noget.

## 1. Opret en Google Cloud API-nøgle

1. Gå til [console.cloud.google.com](https://console.cloud.google.com/), opret et nyt projekt
   (eller brug et eksisterende).
2. Under **APIs & Services → Library**, aktivér:
   - **Geocoding API**
   - **Directions API**
3. Under **Billing**, tilknyt et betalingskort (Google kræver det, men giver typisk $200/måned
   gratis kredit — rigeligt til denne brug).
4. Under **APIs & Services → Credentials → Create Credentials → API key**, opret en nøgle.
5. Klik ind på nøglen → **API restrictions** → vælg kun Geocoding API + Directions API. (Denne
   nøgle bruges kun server-side i `api/`, så en HTTP-referrer-begrænsning giver ikke mening her.)

Gem nøglen — den skal bruges i trin 4 nedenfor, men skal **aldrig** committes til git.

## 2. Push til GitHub

`Adresseliste_HKGYM.xlsx` står i `.gitignore` og bliver ikke committet — repoet indeholder kun
kode, ingen elevadresser.

Opret et tomt repository på github.com, og kør derefter (erstat URL'en):

```bash
git init
git add .
git commit -m "Initial commit: school commute comparator"
git branch -M main
git remote add origin https://github.com/<dit-brugernavn>/<repo-navn>.git
git push -u origin main
```

## 3. Slå GitHub Pages til

Repo → **Settings → Pages** → Source: **Deploy from a branch** → Branch: `main`, folder:
`/docs`. Siden bliver tilgængelig på `https://<dit-brugernavn>.github.io/<repo-navn>/`.

## 4. Deploy proxy-funktionerne til Vercel

1. Gå til [vercel.com](https://vercel.com) → **Add New → Project** → importér det samme
   GitHub-repo.
2. Lad Root Directory være repo-roden (functions i `api/` bliver fundet automatisk).
3. Under **Settings → Environment Variables**, tilføj:
   - `GOOGLE_MAPS_API_KEY` = din nøgle fra trin 1
   - `ALLOWED_ORIGIN` = `https://<dit-brugernavn>.github.io` (begrænser CORS til dit
     GitHub Pages-domæne; kan udelades i starten, men anbefales)
4. Deploy. Noter den URL Vercel giver projektet, fx `https://school-map-abcd.vercel.app`.

## 5. Kobl frontend til API'et

Åbn `docs/app.js`, og ret konstanten øverst:

```js
const API_BASE_URL = 'https://school-map-abcd.vercel.app';
```

Commit og push — GitHub Pages opdaterer automatisk.

## Brug

1. Åbn GitHub Pages-URL'en.
2. Upload elevlistens .xlsx-fil (kolonner **Adresse**, **Post nr.**, **By** fra række 3).
3. Indtast den nuværende skoleadresse og kandidatadressen.
4. Klik **Beregn**.

Tabellen viser for hver elevadresse rejsetiden til den nuværende og den nye adresse (med badge
for transport/cykel), samt ændringen. Klik en kolonneoverskrift for at sortere. **Eksportér
CSV** gemmer resultatet lokalt på din maskine (ikke på serveren).

Vil du prøve en anden kandidatadresse, kan du bare skifte adressen i feltet og klikke **Beregn**
igen — filen skal ikke uploades på ny, så længe siden ikke er genindlæst.

## Lokal udvikling / test

```bash
npm test
```

Kører `tests/trip-logic.test.mjs` — enhedstests af 400m-reglen og "ingen rute → cykel"-logikken
mod fixture-data, uden at kalde Google. Selve `api/`-funktionerne kræver en rigtig Google-nøgle
og kan ikke testes uden en.

## Om privatliv

- Elevlistens fil parses lokalt i browseren (SheetJS, vendoret i `docs/vendor/`) — den bliver
  aldrig uploadet til nogen server som fil.
- For at kunne slå rejsetider op sender siden adresser til `/api/geocode` og koordinater til
  `/api/directions`, som videresender dem til Google og returnerer svaret uden selv at gemme
  noget. Google og Vercel kan have deres egne standard-driftslogs (typisk kortvarige) af disse
  kald — det er et vilkår for at bruge deres API'er/hosting, og kan ikke undgås, hvis man vil
  slå adresser op eksternt.
- Der bruges hverken `localStorage`, `sessionStorage`, cookies eller nogen database — genindlæs
  siden, og alt er væk.

## Om omkostninger

Directions og Geocoding API koster (pr. august 2026) omkring $5 pr. 1000 kald efter det gratis
kvote. Hver elevadresse kræver mindst ét Geocoding-kald og to Directions-kald (nuværende + ny
adresse) pr. klik på "Beregn", plus ekstra kald for cykel-substitutioner. For 193 elever regn
med et par hundrede kald pr. beregning. Ved lav, uregelmæssig brug er dette langt under den
gratis månedlige kredit.
