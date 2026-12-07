# Boligrapport

Daglig rapport (kl. 07 og 17) om:

- nye boligtal fra Boligsiden (pressemeddelelser via Ritzau)
- ejerlejligheder på Nyelandsvej: nye, prisændringer, fjernet/solgt
- boliger du følger (`watchlist.txt`)
- salgspriser for ejerlejligheder på Frederiksberg (2000 + 1800–1999) og huse i Hvidovre: grafer pr. dag/måned og kort
- udbudspriser pr. dag (median kr/m², antal til salg, prisfald pr. uge)
- mulige nedrivningscases i Hvidovre (villaer med grund ≥ 500 m², pointsat – se `bolig/nedrivning.py`)
- Finans Danmarks kvartalstal som baggrund

Siden: https://videsdk.github.io/bolig/

## Følg en bolig

Rediger [`watchlist.txt`](watchlist.txt) (også fra mobilen på github.com) og indsæt et boligsiden-link pr. linje.
Ændringen sætter en kørsel i gang med det samme.

## Notifikationer

Installer appen **ntfy** og abonnér på det emne, der står i repo-secret'en `NTFY_TOPIC`.

## Sådan virker det

`python -m bolig.run --force` henter data og skriver `data/*.json`. GitHub Actions kører det
to gange dagligt, gemmer data i repoet og udgiver `site/` + `data/` på GitHub Pages.

- Boliger til salg: boligsidens søge-API, ca. 10 opslag pr. kørsel.
- Salgspriser: når en bolig forsvinder fra markedet, tjekkes adressen ugentligt, indtil
  et tinglyst salg dukker op (typisk 1–3 måneder). Kun disse salg tæller i grafer og kort; historik før start kommer fra Finans Danmark.
- Uden salg efter 120 dage regnes boligen som trukket tilbage.

Tests: `python -m unittest`
