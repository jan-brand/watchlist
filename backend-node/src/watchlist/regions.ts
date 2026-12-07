// Countries checked by the "In gaengigen Laendern pruefen" button - common
// VPN exit / streaming-catalog countries, not every country TMDb knows
// about. TMDb's /watch/providers endpoint returns every region's data in a
// single API response, so checking this whole list costs exactly one TMDb
// request per title, not one per country.
export const COMMON_REGIONS: [string, string][] = [
  ['DE', 'Deutschland'],
  ['AT', 'Oesterreich'],
  ['CH', 'Schweiz'],
  ['US', 'USA'],
  ['GB', 'Grossbritannien'],
  ['FR', 'Frankreich'],
  ['ES', 'Spanien'],
  ['IT', 'Italien'],
  ['NL', 'Niederlande'],
  ['CA', 'Kanada'],
  ['SE', 'Schweden'],
  ['PL', 'Polen'],
];
