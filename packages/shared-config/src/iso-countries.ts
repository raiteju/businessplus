/**
 * ISO 3166-1 alpha-2 country reference data.
 *
 * The canonical list of every country and territory assigned an ISO
 * 3166-1 alpha-2 code -- 249 entries covering UN member states,
 * observer states, and territories with distinct codes.
 *
 * ---------------------------------------------------------------------
 * WHY THIS FILE LIVES IN `shared-config`, NOT `shared-types`
 * ---------------------------------------------------------------------
 *
 *   The `currency.ts` pattern is: TYPE in `shared-types` (the
 *   `CurrencyCode` union), DATA in `shared-config`
 *   (`CURRENCY_METADATA`, `SUPPORTED_CURRENCY_CODES`). That split is
 *   justified because `CurrencyCode` is a WIRE CONTRACT -- it appears
 *   in `Money`, which crosses every service boundary.
 *
 *   `IsoCountry` is not a wire contract. It is INTERNAL REFERENCE
 *   DATA used by:
 *
 *     - The seed script (`apps/api/src/scripts/seed-countries.ts`)
 *       to populate the `countries` collection.
 *     - The admin enable-picker (eventually, via an API endpoint
 *       that will return a proper wire DTO, not this raw shape).
 *
 *   Because nothing else in the monorepo imports `IsoCountry` from
 *   `@businessplus/shared-types`, keeping the type and the data
 *   together in `shared-config` is simpler than splitting them
 *   across two packages. If a future consumer needs the shape as a
 *   wire contract, promote the type then.
 *
 * ---------------------------------------------------------------------
 * WHY `currency` IS `string`, NOT `CurrencyCode`
 * ---------------------------------------------------------------------
 *
 *   The `CurrencyCode` union in `@businessplus/shared-types` has 38
 *   members -- the set of currencies the PRICING layer can price.
 *   The world has ~180 ISO 4217 codes. Roughly 210 of the 249
 *   countries below have a currency that is NOT in our union.
 *
 *   If `currency` were typed as `CurrencyCode`, this file would fail
 *   to compile for any country whose currency we do not yet support
 *   (Afghanistan's AFN, Albania's ALL, etc.). That is the wrong
 *   shape -- the reference list must be COMPLETE.
 *
 *   Instead:
 *
 *     - `currency` carries the raw ISO 4217 code as a string.
 *     - The enable-flow (a future slice) validates at RUNTIME: if
 *       `IsoCountry.currency` is not in the `CurrencyCode` union,
 *       the country shows a "Currency not yet supported" state in
 *       the admin picker and cannot be enabled until the union is
 *       extended.
 *
 *   This is the correct trade: the reference data is complete and
 *   future-proof; the enable-flow enforces what the platform can
 *   actually support today.
 *
 * ---------------------------------------------------------------------
 * THE `XXX` CURRENCY CODE
 * ---------------------------------------------------------------------
 *
 *   One entry -- Antarctica -- has no currency in ISO 4217. The
 *   correct sentinel is `'XXX'`, the ISO 4217 code for "no currency".
 *   Antarctica is not a plausible market, but it exists in ISO 3166,
 *   so including it with `'XXX'` keeps the list complete. The enable
 *   flow rejects it automatically because `'XXX'` is not in the
 *   `CurrencyCode` union.
 *
 * ---------------------------------------------------------------------
 * SORTING
 * ---------------------------------------------------------------------
 *
 *   Entries are sorted ALPHABETICALLY by English `name`, ignoring
 *   leading articles and diacritics (so "Åland Islands" sorts under
 *   "A" as "Aland", "Côte d'Ivoire" sorts under "C" as "Cote").
 *   This is the standard convention for country dropdowns.
 *
 *   Short letter-group comments (// A, // B, ...) are inserted
 *   between blocks to aid scanning. They carry no semantics --
 *   feel free to keep them aligned as entries are added or removed.
 *
 * ---------------------------------------------------------------------
 * SLUGS
 * ---------------------------------------------------------------------
 *
 *   Each `slug` is lowercase, hyphen-separated, ASCII-only, with
 *   apostrophes and diacritics removed:
 *
 *     Côte d'Ivoire       -> 'cote-divoire'
 *     Åland Islands       -> 'aland-islands'
 *     Curaçao             -> 'curacao'
 *     São Tomé and Príncipe -> 'sao-tome-and-principe'
 *
 *   Slugs are STABLE -- they appear in SEO routes and admin URLs. If
 *   a country's slug ever needs to change, that is a deliberate
 *   migration (redirects for the old slug), not a data edit.
 *
 * ---------------------------------------------------------------------
 * NAME CHOICES -- WHERE THE OFFICIAL ISO NAME WAS NOT USED
 * ---------------------------------------------------------------------
 *
 *   A handful of official ISO 3166-1 names are awkward in a
 *   marketplace dropdown. The pragmatic English name is used
 *   instead:
 *
 *     ISO official name                          -> name in this file
 *     Bonaire, Sint Eustatius and Saba           -> (kept, uninhabited
 *                                                    islands matter for
 *                                                    accuracy)
 *     Saint Martin (French part)                 -> Saint Martin
 *     Sint Maarten (Dutch part)                  -> Sint Maarten
 *     Virgin Islands (British)                   -> British Virgin Islands
 *     Virgin Islands (U.S.)                      -> US Virgin Islands
 *
 *   All other entries use the official ISO name verbatim.
 *
 * ---------------------------------------------------------------------
 * HOW TO ADD A COUNTRY
 * ---------------------------------------------------------------------
 *
 *   1. Insert one `{ code, name, currency, slug }` object into the
 *      array below at the correct alphabetical position.
 *   2. Use the ISO 3166-1 alpha-2 code (uppercase, 2 letters).
 *   3. Use the ISO 4217 currency code (uppercase, 3 letters), or
 *      `'XXX'` for entries with no currency.
 *   4. Run the seed script (`seed-countries.ts`) to upsert the new
 *      entry into the `countries` collection.
 *
 *   No other file needs to change for a country whose currency is
 *   already in the `CurrencyCode` union.
 *
 * ---------------------------------------------------------------------
 * HOW TO ADD A CURRENCY
 * ---------------------------------------------------------------------
 *
 *   Extend the `CurrencyCode` union in
 *   `@businessplus/shared-types/src/currency.ts`, add the metadata
 *   entry in `@businessplus/shared-config/src/currency-config.ts`,
 *   then re-run the seed script. This file does NOT need to change --
 *   `currency` here is a raw string, unaffected by the union.
 */

// ─────────────────────────────────────────────────────────────
// Type
// ─────────────────────────────────────────────────────────────

/**
 * One country or territory with its ISO 3166-1 alpha-2 code, its
 * ISO 4217 currency, and a URL-safe slug for admin URLs.
 *
 * See the file header for why `currency` is typed as `string` rather
 * than `CurrencyCode`, and for the slug conventions.
 */
export interface IsoCountry {
  /**
   * ISO 3166-1 alpha-2 code. Uppercase, exactly two letters.
   * 'AE', 'US', 'NP', 'GB', etc.
   */
  readonly code: string;

  /**
   * Common English name. See the file header for the handful of
   * entries where the ISO official name was shortened for use in a
   * marketplace dropdown.
   */
  readonly name: string;

  /**
   * ISO 4217 currency code. Uppercase, exactly three letters.
   * May be a code not present in the `CurrencyCode` union -- see the
   * file header for why. `'XXX'` means "no currency" (Antarctica).
   */
  readonly currency: string;

  /**
   * URL-safe identifier. Lowercase, hyphen-separated, ASCII-only.
   * See the file header "SLUGS" for the conventions and for why
   * slugs are stable.
   */
  readonly slug: string;
}

// ─────────────────────────────────────────────────────────────
// Data
// ─────────────────────────────────────────────────────────────

export const ISO_COUNTRIES: readonly IsoCountry[] = [
  // A
  { code: 'AF', name: 'Afghanistan', currency: 'AFN', slug: 'afghanistan' },
  { code: 'AX', name: 'Aland Islands', currency: 'EUR', slug: 'aland-islands' },
  { code: 'AL', name: 'Albania', currency: 'ALL', slug: 'albania' },
  { code: 'DZ', name: 'Algeria', currency: 'DZD', slug: 'algeria' },
  { code: 'AS', name: 'American Samoa', currency: 'USD', slug: 'american-samoa' },
  { code: 'AD', name: 'Andorra', currency: 'EUR', slug: 'andorra' },
  { code: 'AO', name: 'Angola', currency: 'AOA', slug: 'angola' },
  { code: 'AI', name: 'Anguilla', currency: 'XCD', slug: 'anguilla' },
  { code: 'AQ', name: 'Antarctica', currency: 'XXX', slug: 'antarctica' },
  { code: 'AG', name: 'Antigua and Barbuda', currency: 'XCD', slug: 'antigua-and-barbuda' },
  { code: 'AR', name: 'Argentina', currency: 'ARS', slug: 'argentina' },
  { code: 'AM', name: 'Armenia', currency: 'AMD', slug: 'armenia' },
  { code: 'AW', name: 'Aruba', currency: 'AWG', slug: 'aruba' },
  { code: 'AU', name: 'Australia', currency: 'AUD', slug: 'australia' },
  { code: 'AT', name: 'Austria', currency: 'EUR', slug: 'austria' },
  { code: 'AZ', name: 'Azerbaijan', currency: 'AZN', slug: 'azerbaijan' },

  // B
  { code: 'BS', name: 'Bahamas', currency: 'BSD', slug: 'bahamas' },
  { code: 'BH', name: 'Bahrain', currency: 'BHD', slug: 'bahrain' },
  { code: 'BD', name: 'Bangladesh', currency: 'BDT', slug: 'bangladesh' },
  { code: 'BB', name: 'Barbados', currency: 'BBD', slug: 'barbados' },
  { code: 'BY', name: 'Belarus', currency: 'BYN', slug: 'belarus' },
  { code: 'BE', name: 'Belgium', currency: 'EUR', slug: 'belgium' },
  { code: 'BZ', name: 'Belize', currency: 'BZD', slug: 'belize' },
  { code: 'BJ', name: 'Benin', currency: 'XOF', slug: 'benin' },
  { code: 'BM', name: 'Bermuda', currency: 'BMD', slug: 'bermuda' },
  { code: 'BT', name: 'Bhutan', currency: 'BTN', slug: 'bhutan' },
  { code: 'BO', name: 'Bolivia', currency: 'BOB', slug: 'bolivia' },
  { code: 'BQ', name: 'Bonaire, Sint Eustatius and Saba', currency: 'USD', slug: 'bonaire-sint-eustatius-and-saba' },
  { code: 'BA', name: 'Bosnia and Herzegovina', currency: 'BAM', slug: 'bosnia-and-herzegovina' },
  { code: 'BW', name: 'Botswana', currency: 'BWP', slug: 'botswana' },
  { code: 'BV', name: 'Bouvet Island', currency: 'NOK', slug: 'bouvet-island' },
  { code: 'BR', name: 'Brazil', currency: 'BRL', slug: 'brazil' },
  { code: 'IO', name: 'British Indian Ocean Territory', currency: 'USD', slug: 'british-indian-ocean-territory' },
  { code: 'VG', name: 'British Virgin Islands', currency: 'USD', slug: 'british-virgin-islands' },
  { code: 'BN', name: 'Brunei', currency: 'BND', slug: 'brunei' },
  { code: 'BG', name: 'Bulgaria', currency: 'BGN', slug: 'bulgaria' },
  { code: 'BF', name: 'Burkina Faso', currency: 'XOF', slug: 'burkina-faso' },
  { code: 'BI', name: 'Burundi', currency: 'BIF', slug: 'burundi' },

  // C
  { code: 'CV', name: 'Cabo Verde', currency: 'CVE', slug: 'cabo-verde' },
  { code: 'KH', name: 'Cambodia', currency: 'KHR', slug: 'cambodia' },
  { code: 'CM', name: 'Cameroon', currency: 'XAF', slug: 'cameroon' },
  { code: 'CA', name: 'Canada', currency: 'CAD', slug: 'canada' },
  { code: 'KY', name: 'Cayman Islands', currency: 'KYD', slug: 'cayman-islands' },
  { code: 'CF', name: 'Central African Republic', currency: 'XAF', slug: 'central-african-republic' },
  { code: 'TD', name: 'Chad', currency: 'XAF', slug: 'chad' },
  { code: 'CL', name: 'Chile', currency: 'CLP', slug: 'chile' },
  { code: 'CN', name: 'China', currency: 'CNY', slug: 'china' },
  { code: 'CX', name: 'Christmas Island', currency: 'AUD', slug: 'christmas-island' },
  { code: 'CC', name: 'Cocos Islands', currency: 'AUD', slug: 'cocos-islands' },
  { code: 'CO', name: 'Colombia', currency: 'COP', slug: 'colombia' },
  { code: 'KM', name: 'Comoros', currency: 'KMF', slug: 'comoros' },
  { code: 'CK', name: 'Cook Islands', currency: 'NZD', slug: 'cook-islands' },
  { code: 'CR', name: 'Costa Rica', currency: 'CRC', slug: 'costa-rica' },
  { code: 'CI', name: "Cote d'Ivoire", currency: 'XOF', slug: 'cote-divoire' },
  { code: 'HR', name: 'Croatia', currency: 'EUR', slug: 'croatia' },
  { code: 'CU', name: 'Cuba', currency: 'CUP', slug: 'cuba' },
  { code: 'CW', name: 'Curacao', currency: 'ANG', slug: 'curacao' },
  { code: 'CY', name: 'Cyprus', currency: 'EUR', slug: 'cyprus' },
  { code: 'CZ', name: 'Czechia', currency: 'CZK', slug: 'czechia' },

  // D
  { code: 'CD', name: 'Democratic Republic of the Congo', currency: 'CDF', slug: 'democratic-republic-of-the-congo' },
  { code: 'DK', name: 'Denmark', currency: 'DKK', slug: 'denmark' },
  { code: 'DJ', name: 'Djibouti', currency: 'DJF', slug: 'djibouti' },
  { code: 'DM', name: 'Dominica', currency: 'XCD', slug: 'dominica' },
  { code: 'DO', name: 'Dominican Republic', currency: 'DOP', slug: 'dominican-republic' },

  // E
  { code: 'EC', name: 'Ecuador', currency: 'USD', slug: 'ecuador' },
  { code: 'EG', name: 'Egypt', currency: 'EGP', slug: 'egypt' },
  { code: 'SV', name: 'El Salvador', currency: 'USD', slug: 'el-salvador' },
  { code: 'GQ', name: 'Equatorial Guinea', currency: 'XAF', slug: 'equatorial-guinea' },
  { code: 'ER', name: 'Eritrea', currency: 'ERN', slug: 'eritrea' },
  { code: 'EE', name: 'Estonia', currency: 'EUR', slug: 'estonia' },
  { code: 'SZ', name: 'Eswatini', currency: 'SZL', slug: 'eswatini' },
  { code: 'ET', name: 'Ethiopia', currency: 'ETB', slug: 'ethiopia' },

  // F
  { code: 'FK', name: 'Falkland Islands', currency: 'FKP', slug: 'falkland-islands' },
  { code: 'FO', name: 'Faroe Islands', currency: 'DKK', slug: 'faroe-islands' },
  { code: 'FJ', name: 'Fiji', currency: 'FJD', slug: 'fiji' },
  { code: 'FI', name: 'Finland', currency: 'EUR', slug: 'finland' },
  { code: 'FR', name: 'France', currency: 'EUR', slug: 'france' },
  { code: 'GF', name: 'French Guiana', currency: 'EUR', slug: 'french-guiana' },
  { code: 'PF', name: 'French Polynesia', currency: 'XPF', slug: 'french-polynesia' },
  { code: 'TF', name: 'French Southern Territories', currency: 'EUR', slug: 'french-southern-territories' },

  // G
  { code: 'GA', name: 'Gabon', currency: 'XAF', slug: 'gabon' },
  { code: 'GM', name: 'Gambia', currency: 'GMD', slug: 'gambia' },
  { code: 'GE', name: 'Georgia', currency: 'GEL', slug: 'georgia' },
  { code: 'DE', name: 'Germany', currency: 'EUR', slug: 'germany' },
  { code: 'GH', name: 'Ghana', currency: 'GHS', slug: 'ghana' },
  { code: 'GI', name: 'Gibraltar', currency: 'GIP', slug: 'gibraltar' },
  { code: 'GR', name: 'Greece', currency: 'EUR', slug: 'greece' },
  { code: 'GL', name: 'Greenland', currency: 'DKK', slug: 'greenland' },
  { code: 'GD', name: 'Grenada', currency: 'XCD', slug: 'grenada' },
  { code: 'GP', name: 'Guadeloupe', currency: 'EUR', slug: 'guadeloupe' },
  { code: 'GU', name: 'Guam', currency: 'USD', slug: 'guam' },
  { code: 'GT', name: 'Guatemala', currency: 'GTQ', slug: 'guatemala' },
  { code: 'GG', name: 'Guernsey', currency: 'GBP', slug: 'guernsey' },
  { code: 'GN', name: 'Guinea', currency: 'GNF', slug: 'guinea' },
  { code: 'GW', name: 'Guinea-Bissau', currency: 'XOF', slug: 'guinea-bissau' },
  { code: 'GY', name: 'Guyana', currency: 'GYD', slug: 'guyana' },

  // H
  { code: 'HT', name: 'Haiti', currency: 'HTG', slug: 'haiti' },
  { code: 'HM', name: 'Heard Island and McDonald Islands', currency: 'AUD', slug: 'heard-island-and-mcdonald-islands' },
  { code: 'HN', name: 'Honduras', currency: 'HNL', slug: 'honduras' },
  { code: 'HK', name: 'Hong Kong', currency: 'HKD', slug: 'hong-kong' },
  { code: 'HU', name: 'Hungary', currency: 'HUF', slug: 'hungary' },

  // I
  { code: 'IS', name: 'Iceland', currency: 'ISK', slug: 'iceland' },
  { code: 'IN', name: 'India', currency: 'INR', slug: 'india' },
  { code: 'ID', name: 'Indonesia', currency: 'IDR', slug: 'indonesia' },
  { code: 'IR', name: 'Iran', currency: 'IRR', slug: 'iran' },
  { code: 'IQ', name: 'Iraq', currency: 'IQD', slug: 'iraq' },
  { code: 'IE', name: 'Ireland', currency: 'EUR', slug: 'ireland' },
  { code: 'IM', name: 'Isle of Man', currency: 'GBP', slug: 'isle-of-man' },
  { code: 'IL', name: 'Israel', currency: 'ILS', slug: 'israel' },
  { code: 'IT', name: 'Italy', currency: 'EUR', slug: 'italy' },

  // J
  { code: 'JM', name: 'Jamaica', currency: 'JMD', slug: 'jamaica' },
  { code: 'JP', name: 'Japan', currency: 'JPY', slug: 'japan' },
  { code: 'JE', name: 'Jersey', currency: 'GBP', slug: 'jersey' },
  { code: 'JO', name: 'Jordan', currency: 'JOD', slug: 'jordan' },

  // K
  { code: 'KZ', name: 'Kazakhstan', currency: 'KZT', slug: 'kazakhstan' },
  { code: 'KE', name: 'Kenya', currency: 'KES', slug: 'kenya' },
  { code: 'KI', name: 'Kiribati', currency: 'AUD', slug: 'kiribati' },
  { code: 'KW', name: 'Kuwait', currency: 'KWD', slug: 'kuwait' },
  { code: 'KG', name: 'Kyrgyzstan', currency: 'KGS', slug: 'kyrgyzstan' },

  // L
  { code: 'LA', name: 'Laos', currency: 'LAK', slug: 'laos' },
  { code: 'LV', name: 'Latvia', currency: 'EUR', slug: 'latvia' },
  { code: 'LB', name: 'Lebanon', currency: 'LBP', slug: 'lebanon' },
  { code: 'LS', name: 'Lesotho', currency: 'LSL', slug: 'lesotho' },
  { code: 'LR', name: 'Liberia', currency: 'LRD', slug: 'liberia' },
  { code: 'LY', name: 'Libya', currency: 'LYD', slug: 'libya' },
  { code: 'LI', name: 'Liechtenstein', currency: 'CHF', slug: 'liechtenstein' },
  { code: 'LT', name: 'Lithuania', currency: 'EUR', slug: 'lithuania' },
  { code: 'LU', name: 'Luxembourg', currency: 'EUR', slug: 'luxembourg' },

  // M
  { code: 'MO', name: 'Macao', currency: 'MOP', slug: 'macao' },
  { code: 'MG', name: 'Madagascar', currency: 'MGA', slug: 'madagascar' },
  { code: 'MW', name: 'Malawi', currency: 'MWK', slug: 'malawi' },
  { code: 'MY', name: 'Malaysia', currency: 'MYR', slug: 'malaysia' },
  { code: 'MV', name: 'Maldives', currency: 'MVR', slug: 'maldives' },
  { code: 'ML', name: 'Mali', currency: 'XOF', slug: 'mali' },
  { code: 'MT', name: 'Malta', currency: 'EUR', slug: 'malta' },
  { code: 'MH', name: 'Marshall Islands', currency: 'USD', slug: 'marshall-islands' },
  { code: 'MQ', name: 'Martinique', currency: 'EUR', slug: 'martinique' },
  { code: 'MR', name: 'Mauritania', currency: 'MRU', slug: 'mauritania' },
  { code: 'MU', name: 'Mauritius', currency: 'MUR', slug: 'mauritius' },
  { code: 'YT', name: 'Mayotte', currency: 'EUR', slug: 'mayotte' },
  { code: 'MX', name: 'Mexico', currency: 'MXN', slug: 'mexico' },
  { code: 'FM', name: 'Micronesia', currency: 'USD', slug: 'micronesia' },
  { code: 'MD', name: 'Moldova', currency: 'MDL', slug: 'moldova' },
  { code: 'MC', name: 'Monaco', currency: 'EUR', slug: 'monaco' },
  { code: 'MN', name: 'Mongolia', currency: 'MNT', slug: 'mongolia' },
  { code: 'ME', name: 'Montenegro', currency: 'EUR', slug: 'montenegro' },
  { code: 'MS', name: 'Montserrat', currency: 'XCD', slug: 'montserrat' },
  { code: 'MA', name: 'Morocco', currency: 'MAD', slug: 'morocco' },
  { code: 'MZ', name: 'Mozambique', currency: 'MZN', slug: 'mozambique' },
  { code: 'MM', name: 'Myanmar', currency: 'MMK', slug: 'myanmar' },

  // N
  { code: 'NA', name: 'Namibia', currency: 'NAD', slug: 'namibia' },
  { code: 'NR', name: 'Nauru', currency: 'AUD', slug: 'nauru' },
  { code: 'NP', name: 'Nepal', currency: 'NPR', slug: 'nepal' },
  { code: 'NL', name: 'Netherlands', currency: 'EUR', slug: 'netherlands' },
  { code: 'NC', name: 'New Caledonia', currency: 'XPF', slug: 'new-caledonia' },
  { code: 'NZ', name: 'New Zealand', currency: 'NZD', slug: 'new-zealand' },
  { code: 'NI', name: 'Nicaragua', currency: 'NIO', slug: 'nicaragua' },
  { code: 'NE', name: 'Niger', currency: 'XOF', slug: 'niger' },
  { code: 'NG', name: 'Nigeria', currency: 'NGN', slug: 'nigeria' },
  { code: 'NU', name: 'Niue', currency: 'NZD', slug: 'niue' },
  { code: 'NF', name: 'Norfolk Island', currency: 'AUD', slug: 'norfolk-island' },
  { code: 'KP', name: 'North Korea', currency: 'KPW', slug: 'north-korea' },
  { code: 'MK', name: 'North Macedonia', currency: 'MKD', slug: 'north-macedonia' },
  { code: 'MP', name: 'Northern Mariana Islands', currency: 'USD', slug: 'northern-mariana-islands' },
  { code: 'NO', name: 'Norway', currency: 'NOK', slug: 'norway' },

  // O
  { code: 'OM', name: 'Oman', currency: 'OMR', slug: 'oman' },

  // P
  { code: 'PK', name: 'Pakistan', currency: 'PKR', slug: 'pakistan' },
  { code: 'PW', name: 'Palau', currency: 'USD', slug: 'palau' },
  { code: 'PS', name: 'Palestine', currency: 'ILS', slug: 'palestine' },
  { code: 'PA', name: 'Panama', currency: 'PAB', slug: 'panama' },
  { code: 'PG', name: 'Papua New Guinea', currency: 'PGK', slug: 'papua-new-guinea' },
  { code: 'PY', name: 'Paraguay', currency: 'PYG', slug: 'paraguay' },
  { code: 'PE', name: 'Peru', currency: 'PEN', slug: 'peru' },
  { code: 'PH', name: 'Philippines', currency: 'PHP', slug: 'philippines' },
  { code: 'PN', name: 'Pitcairn', currency: 'NZD', slug: 'pitcairn' },
  { code: 'PL', name: 'Poland', currency: 'PLN', slug: 'poland' },
  { code: 'PT', name: 'Portugal', currency: 'EUR', slug: 'portugal' },
  { code: 'PR', name: 'Puerto Rico', currency: 'USD', slug: 'puerto-rico' },

  // Q
  { code: 'QA', name: 'Qatar', currency: 'QAR', slug: 'qatar' },

  // R
  { code: 'CG', name: 'Republic of the Congo', currency: 'XAF', slug: 'republic-of-the-congo' },
  { code: 'RE', name: 'Reunion', currency: 'EUR', slug: 'reunion' },
  { code: 'RO', name: 'Romania', currency: 'RON', slug: 'romania' },
  { code: 'RU', name: 'Russia', currency: 'RUB', slug: 'russia' },
  { code: 'RW', name: 'Rwanda', currency: 'RWF', slug: 'rwanda' },

  // S
  { code: 'BL', name: 'Saint Barthelemy', currency: 'EUR', slug: 'saint-barthelemy' },
  { code: 'SH', name: 'Saint Helena', currency: 'SHP', slug: 'saint-helena' },
  { code: 'KN', name: 'Saint Kitts and Nevis', currency: 'XCD', slug: 'saint-kitts-and-nevis' },
  { code: 'LC', name: 'Saint Lucia', currency: 'XCD', slug: 'saint-lucia' },
  { code: 'MF', name: 'Saint Martin', currency: 'EUR', slug: 'saint-martin' },
  { code: 'PM', name: 'Saint Pierre and Miquelon', currency: 'EUR', slug: 'saint-pierre-and-miquelon' },
  { code: 'VC', name: 'Saint Vincent and the Grenadines', currency: 'XCD', slug: 'saint-vincent-and-the-grenadines' },
  { code: 'WS', name: 'Samoa', currency: 'WST', slug: 'samoa' },
  { code: 'SM', name: 'San Marino', currency: 'EUR', slug: 'san-marino' },
  { code: 'ST', name: 'Sao Tome and Principe', currency: 'STN', slug: 'sao-tome-and-principe' },
  { code: 'SA', name: 'Saudi Arabia', currency: 'SAR', slug: 'saudi-arabia' },
  { code: 'SN', name: 'Senegal', currency: 'XOF', slug: 'senegal' },
  { code: 'RS', name: 'Serbia', currency: 'RSD', slug: 'serbia' },
  { code: 'SC', name: 'Seychelles', currency: 'SCR', slug: 'seychelles' },
  { code: 'SL', name: 'Sierra Leone', currency: 'SLE', slug: 'sierra-leone' },
  { code: 'SG', name: 'Singapore', currency: 'SGD', slug: 'singapore' },
  { code: 'SX', name: 'Sint Maarten', currency: 'ANG', slug: 'sint-maarten' },
  { code: 'SK', name: 'Slovakia', currency: 'EUR', slug: 'slovakia' },
  { code: 'SI', name: 'Slovenia', currency: 'EUR', slug: 'slovenia' },
  { code: 'SB', name: 'Solomon Islands', currency: 'SBD', slug: 'solomon-islands' },
  { code: 'SO', name: 'Somalia', currency: 'SOS', slug: 'somalia' },
  { code: 'ZA', name: 'South Africa', currency: 'ZAR', slug: 'south-africa' },
  { code: 'GS', name: 'South Georgia and the South Sandwich Islands', currency: 'GBP', slug: 'south-georgia-and-the-south-sandwich-islands' },
  { code: 'KR', name: 'South Korea', currency: 'KRW', slug: 'south-korea' },
  { code: 'SS', name: 'South Sudan', currency: 'SSP', slug: 'south-sudan' },
  { code: 'ES', name: 'Spain', currency: 'EUR', slug: 'spain' },
  { code: 'LK', name: 'Sri Lanka', currency: 'LKR', slug: 'sri-lanka' },
  { code: 'SD', name: 'Sudan', currency: 'SDG', slug: 'sudan' },
  { code: 'SR', name: 'Suriname', currency: 'SRD', slug: 'suriname' },
  { code: 'SJ', name: 'Svalbard and Jan Mayen', currency: 'NOK', slug: 'svalbard-and-jan-mayen' },
  { code: 'SE', name: 'Sweden', currency: 'SEK', slug: 'sweden' },
  { code: 'CH', name: 'Switzerland', currency: 'CHF', slug: 'switzerland' },
  { code: 'SY', name: 'Syria', currency: 'SYP', slug: 'syria' },

  // T
  { code: 'TW', name: 'Taiwan', currency: 'TWD', slug: 'taiwan' },
  { code: 'TJ', name: 'Tajikistan', currency: 'TJS', slug: 'tajikistan' },
  { code: 'TZ', name: 'Tanzania', currency: 'TZS', slug: 'tanzania' },
  { code: 'TH', name: 'Thailand', currency: 'THB', slug: 'thailand' },
  { code: 'TL', name: 'Timor-Leste', currency: 'USD', slug: 'timor-leste' },
  { code: 'TG', name: 'Togo', currency: 'XOF', slug: 'togo' },
  { code: 'TK', name: 'Tokelau', currency: 'NZD', slug: 'tokelau' },
  { code: 'TO', name: 'Tonga', currency: 'TOP', slug: 'tonga' },
  { code: 'TT', name: 'Trinidad and Tobago', currency: 'TTD', slug: 'trinidad-and-tobago' },
  { code: 'TN', name: 'Tunisia', currency: 'TND', slug: 'tunisia' },
  { code: 'TR', name: 'Turkey', currency: 'TRY', slug: 'turkey' },
  { code: 'TM', name: 'Turkmenistan', currency: 'TMT', slug: 'turkmenistan' },
  { code: 'TC', name: 'Turks and Caicos Islands', currency: 'USD', slug: 'turks-and-caicos-islands' },
  { code: 'TV', name: 'Tuvalu', currency: 'AUD', slug: 'tuvalu' },

  // U
  { code: 'UG', name: 'Uganda', currency: 'UGX', slug: 'uganda' },
  { code: 'UA', name: 'Ukraine', currency: 'UAH', slug: 'ukraine' },
  { code: 'AE', name: 'United Arab Emirates', currency: 'AED', slug: 'united-arab-emirates' },
  { code: 'GB', name: 'United Kingdom', currency: 'GBP', slug: 'united-kingdom' },
  { code: 'US', name: 'United States', currency: 'USD', slug: 'united-states' },
  { code: 'UM', name: 'United States Minor Outlying Islands', currency: 'USD', slug: 'united-states-minor-outlying-islands' },
  { code: 'VI', name: 'US Virgin Islands', currency: 'USD', slug: 'us-virgin-islands' },
  { code: 'UY', name: 'Uruguay', currency: 'UYU', slug: 'uruguay' },
  { code: 'UZ', name: 'Uzbekistan', currency: 'UZS', slug: 'uzbekistan' },

  // V
  { code: 'VU', name: 'Vanuatu', currency: 'VUV', slug: 'vanuatu' },
  { code: 'VA', name: 'Vatican City', currency: 'EUR', slug: 'vatican-city' },
  { code: 'VE', name: 'Venezuela', currency: 'VES', slug: 'venezuela' },
  { code: 'VN', name: 'Vietnam', currency: 'VND', slug: 'vietnam' },

  // W
  { code: 'WF', name: 'Wallis and Futuna', currency: 'XPF', slug: 'wallis-and-futuna' },
  { code: 'EH', name: 'Western Sahara', currency: 'MAD', slug: 'western-sahara' },

  // Y
  { code: 'YE', name: 'Yemen', currency: 'YER', slug: 'yemen' },

  // Z
  { code: 'ZM', name: 'Zambia', currency: 'ZMW', slug: 'zambia' },
  { code: 'ZW', name: 'Zimbabwe', currency: 'ZWL', slug: 'zimbabwe' },
];

// ─────────────────────────────────────────────────────────────
// Lookup helper
// ─────────────────────────────────────────────────────────────

/**
 * O(1) lookup table keyed by ISO alpha-2 code.
 *
 * Built once at module load from `ISO_COUNTRIES`. Consumers that
 * need to resolve a specific code (the seed script's "does this
 * country exist in the DB?" probe; the enable-flow's validation of
 * a submitted code) should use this map rather than scanning the
 * array.
 */
export const ISO_COUNTRIES_BY_CODE: ReadonlyMap<string, IsoCountry> =
  new Map(ISO_COUNTRIES.map((c) => [c.code, c]));

/**
 * Resolve a country by ISO alpha-2 code. Returns `undefined` for an
 * unknown code -- the caller decides whether that is an error.
 *
 * The code is uppercased before lookup so a caller passing 'ae'
 * gets the same result as a caller passing 'AE'. The stored codes
 * are always uppercase; this normalization spares every caller the
 * `.toUpperCase()`.
 */
export function getIsoCountry(code: string): IsoCountry | undefined {
  return ISO_COUNTRIES_BY_CODE.get(code.toUpperCase());
}