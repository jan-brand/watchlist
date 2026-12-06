"""A curated list of streaming provider names commonly available in
Germany, spelled exactly as TMDb/JustWatch return them in
`/watch/providers` responses (see tmdb.py). Used for the "which services
do you subscribe to" checkbox list in account settings - matching against
this exact spelling is what lets the UI highlight "you already have this"
badges and lets notifications filter by subscription.

Not exhaustive - the UI also lets an account add an arbitrary provider name
that isn't in this list (stored exactly as typed), for anything TMDb knows
about that this list doesn't.
"""

KNOWN_PROVIDERS_DE = [
    "Netflix",
    "Netflix basic with Ads",
    "Amazon Prime Video",
    "Disney Plus",
    "Apple TV Plus",
    "Sky Go",
    "WOW",
    "Paramount Plus",
    "MagentaTV",
    "RTL+",
    "Joyn Plus",
    "Crunchyroll",
    "MUBI",
    "YouTube Premium",
]
