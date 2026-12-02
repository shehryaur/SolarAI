# Verified Regulatory & Pricing Sources (As of Dec 2, 2026)

## 1. NEPRA Prosumer Regulations 2026 (Net Billing)
- **Primary PDF (Saved locally):** `docs/sources/nepra-prosumer-2026-sro-251.pdf`
  - **Official URL:** `https://nepra.org.pk/Legislation/3-Reg/3.35%20NEPRA%20%20Prosumer%20Regulations%202026/NEPRA%20Prosumer%20Regulations%20(SRO%20251(I)2026)%2009-02-26.PDF`
  - **Notification:** S.R.O. 251(I)/2026 (9 February 2026) — repeals 2015 Net Metering Regulations; introduces Net Billing; export credited at **NAEPP**; capacity capped at **1× sanctioned load**; 3-phase 400V or 11kV up to 1 MW; 5-year agreement term.
- **Grandfathering Amendment:** S.R.O. 547(I)/2026 (2 April 2026, retrospective to 9 Feb 2026)
  - Existing pre-Feb 9, 2026 net-metered prosumers retain legacy billing rate/mechanism until agreement expiry unless materially modified.
- **DISCO Direct Approval (≤25 kW):** S.R.O. 1330(I)/2026 (6 August 2026)
  - Distributed generation ≤25 kW no longer needs NEPRA concurrence; DISCO (IESCO, LESCO, KE, MEPCO, etc.) grants approval directly.
- **CY2026 NAEPP / NAPPP Rate Determination:** NEPRA decision on CPPA-G Power Purchase Price Forecast (7 January 2026)
  - **NAEPP (New Net Billing export rate):** **Rs. 8.13/kWh** (corroborated by IESCO circular Feb 25, 2026 and Q2 periodic reference).
  - **NAPPP (Legacy 2015 Net Metering export rate):** **Rs. 25.32/kWh**.

## 2. NEPRA Uniform Domestic Tariffs 2026
- **Notification:** S.R.O. 279(I)/2026 (effective 12 February 2026) — Federal Government / NEPRA uniform consumer-end residential schedule across XWDISCOs (IESCO, LESCO, FESCO, MEPCO, etc.) & KE:
  - **Protected (<5 kW, ≤200 kWh for 6 consecutive months):** Lifeline ≤50 `Rs 3.95`, Lifeline 51–100 `Rs 7.74`, 1–100 `Rs 10.54`, 101–200 `Rs 13.01` (+ FC surcharge `Rs 1.43/kWh`).
  - **Un-Protected (<5 kW, whole-consumption slab billing — no previous-slab benefit):** 1–100 `Rs 22.44`, 101–200 `Rs 28.91`, 201–300 `Rs 33.10`, 301–400 `Rs 36.46`, 401–500 `Rs 38.95`, 501–600 `Rs 40.22`, 601–700 `Rs 41.85`, >700 `Rs 47.20` (+ FC surcharge `Rs 3.23/kWh`).
  - **Residential Time-of-Use (TOU, ≥5 kW sanctioned load):** Peak `Rs 46.85/kWh`, Off-Peak `Rs 34.53/kWh` (+ FC surcharge `Rs 3.23/kWh`).

## 3. Free Solar & Astronomy Data Sources
- **NASA POWER API:** `https://power.larc.nasa.gov/api/temporal/climatology/point` (Peak Sun Hours / All-Sky Insolation, no API key)
- **Open-Meteo Solar API:** `https://api.open-meteo.com/v1/forecast` (Hourly radiation & cloud cover, no API key)
- **SunCalc:** Exact local solar azimuth & altitude geometry (`suncalc` package, offline)
