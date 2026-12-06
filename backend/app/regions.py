"""List of countries checked by the "In gaengigen Laendern pruefen" button -
i.e. the countries someone with a VPN would plausibly switch to in order to
reach a title that isn't available in the default region (TMDB_REGION, DE by
default). Deliberately covers common VPN exit / streaming-catalog countries,
not every country TMDb knows about.

TMDb's /watch/providers endpoint returns every region's data in a single API
response (see tmdb.get_watch_providers_multi), so checking this whole list
costs exactly one TMDb request per title, not one per country.
"""

COMMON_REGIONS: list[tuple[str, str]] = [
    ("DE", "Deutschland"),
    ("AT", "Oesterreich"),
    ("CH", "Schweiz"),
    ("US", "USA"),
    ("GB", "Grossbritannien"),
    ("FR", "Frankreich"),
    ("ES", "Spanien"),
    ("IT", "Italien"),
    ("NL", "Niederlande"),
    ("CA", "Kanada"),
    ("SE", "Schweden"),
    ("PL", "Polen"),
]
