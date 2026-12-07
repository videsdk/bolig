# Boligrapport

Daglig rapport (kl. 07 og 17) om:

- nye boligtal fra Boligsiden (pressemeddelelser via Ritzau)
- ejerlejligheder på Nyelandsvej: nye, prisændringer, fjernet/solgt
- boliger du følger (`watchlist.txt`)
- salgspriser for ejerlejligheder på Frederiksberg (2000 + 1800–1999) og huse i Hvidovre: grafer pr. dag/måned og kort
- udbudspriser pr. dag (median kr/m², antal til salg, prisfald pr. uge)
- villaer til salg i Hvidovre med husdata: oversvømmelse (havvand + skybrud), vejstøj, haveretning og
  skygge, trafiktal, jordforurening og lokalplan – filtre, kort og sammenligning af 2–4 boliger
  (se `bolig/husinfo.py`)
- mulige nedrivningscases i Hvidovre (villaer med grund ≥ 500 m², pointsat – se `bolig/nedrivning.py`)
- Finans Danmarks kvartalstal som baggrund

Siden: https://videsdk.github.io/bolig/

## Følg en bolig

Rediger [`watchlist.txt`](watchlist.txt) (også fra mobilen på github.com) og indsæt et boligsiden-link pr. linje.
Ændringen sætter en kørsel i gang med det samme.

## Notifikationer

Installer appen **ntfy** og abonnér på det emne, der står i repo-secret'en `NTFY_TOPIC`.

## Søgekriterier (privat push)

Gem dine kriterier i repo-secret'en `SOEGEKRITERIER` (Settings → Secrets and variables → Actions),
én regel pr. linje eller adskilt med `;`, fx

    pris <= 9 mio; m2 >= 130; grund >= 600
    oversvømmelse <= lav; støj < 60; have = S,SV,V; jord = nej; energi <= D

Nøgler: `pris`, `m2`, `grund`, `kaelder`, `vaerelser`, `byggeaar`, `energi`, `oversvoemmelse`
(ingen/lav/mellem/høj), `stoej` (dB), `have` (N, NØ, Ø, SØ, S, SV, V, NV), `jord`, `trafik` (biler/døgn), `postnr`.
Når en villa i Hvidovre matcher for første gang, eller en match falder i pris, får du en ntfy-besked.
Kriterierne og hvilke boliger der matcher skrives ikke i repoet – kun saltede hashes.

## Sådan virker det

`python -m bolig.run --force` henter data og skriver `data/*.json`. GitHub Actions kører det
to gange dagligt, gemmer data i repoet og udgiver `site/` + `data/` på GitHub Pages.

- Boliger til salg: boligsidens søge-API, ca. 10 opslag pr. kørsel.
- Salgspriser: når en bolig forsvinder fra markedet, tjekkes adressen ugentligt, indtil
  et tinglyst salg dukker op (typisk 1–3 måneder). Kun disse salg tæller i grafer og kort; historik før start kommer fra Finans Danmark.
- Uden salg efter 120 dage regnes boligen som trukket tilbage.

Tests: `python -m unittest`
