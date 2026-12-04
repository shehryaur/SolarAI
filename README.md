# SolarAI

A phone-first web app that tells Pakistani families what solar setup they actually need.

Take a photo of your electricity bill, record a short video of your roof, answer a few questions, and get a clear answer: which system, what it costs, how much you save, and how long it takes to pay back. In Urdu or English.

## What it does

- **Reads your bill.** Units used, heaviest months, peak vs off-peak, when to run heavy appliances, and how many units to cut to drop to a cheaper slab.
- **Scans your roof.** Finds walls, water tanks and trees that will shade the panels, from a phone video.
- **Compares 6 options.** Stay on grid, swap old appliances, on-grid solar, hybrid with tubular battery, hybrid with lithium, generator. Each one with cost, savings and payback, inside your budget.
- **Follows the 2026 NEPRA rules.** 3-phase meter for net billing, Rs 8.13 export rate, system capped at your sanctioned load.
- **Checks real prices.** Facebook Marketplace, Daraz and OLX, with fake, used and bundled listings filtered out. Rechecks every 3 hours and tells you when something better shows up.
- **Checks your installer's quote.** Flags missing safety parts and gives a safety score.
- **Helps the installer.** Phone angle tool, a labelled roof photo showing which way to face the panels, and the full parts list.
- **Finds shops.** Map of nearby solar and electrical shops.

## How it's built

```mermaid
flowchart TB
    subgraph Phone["📱 Phone (Next.js app)"]
        direction LR
        Home["Home<br/>audit wizard + results"]
        Market["Market<br/>search, parts, 3h auto-check"]
        Roof["Roof<br/>video scan"]
        Installer["Installer<br/>angle tool, roof photo, parts"]
        Shops["Shops<br/>map"]
    end

    subgraph API["Next.js API routes"]
        AgentAPI["/api/agent<br/>(streams events)"]
        RoofAPI["/api/roof-scan"]
        MarketAPI["/api/market"]
        QuoteAPI["/api/quote"]
        StoresAPI["/api/stores"]
        AuditAPI["/api/audit/[id]"]
    end

    subgraph Agent["🤖 Audit agent"]
        Planner["Planner LLM<br/>Gemini or Claude<br/>(offline planner if no key)"]
        Tools["Tools<br/>read_bill_photo · scan_roof_photos · read_quote<br/>get_solar_resource · compute_shading · analyze_load<br/>check_rules · run_scenarios · audit_quote<br/>lookup_market · ask_user · finalize_report"]
        Vision["Vision readers<br/>bill · roof frames · quote · appliances"]
    end

    subgraph Engine["⚙️ Engine (pure code, every number comes from here)"]
        Tariff["Tariffs + slabs"]
        Rules["NEPRA 2026 rules"]
        Sizing["Sizing + battery + generator"]
        Payback["Scenarios + payback"]
        BillSum["Bill summary"]
        Clean["Market clean-up"]
        Verify["Verifier<br/>checks every number"]
    end

    subgraph Outside["🌐 Outside data"]
        Sun["NASA POWER / Open-Meteo<br/>sun hours"]
        Shops2["FB Marketplace · Daraz · OLX"]
        OSM["OpenStreetMap<br/>shops + city names"]
    end

    subgraph Store["💾 Storage"]
        DB["Firestore<br/>or local files / memory"]
    end

    Home --> AgentAPI
    Roof --> RoofAPI
    Installer --> RoofAPI
    Market --> MarketAPI
    Market --> QuoteAPI
    Shops --> StoresAPI

    AgentAPI --> Planner
    Planner <--> Tools
    Tools --> Vision
    Tools --> Engine
    Tools --> Sun
    Tools --> Shops2
    RoofAPI --> Vision
    MarketAPI --> Shops2
    MarketAPI --> Clean
    StoresAPI --> OSM

    Payback --> Verify
    Verify -->|"rejects made-up numbers"| Planner
    AgentAPI --> DB
    AuditAPI --> DB
```

### One audit, step by step

```mermaid
sequenceDiagram
    autonumber
    participant U as User (phone)
    participant A as /api/agent
    participant P as Planner LLM
    participant V as Vision
    participant E as Engine
    participant M as Marketplaces
    participant C as Verifier

    U->>A: bill photo, roof video frames, answers, budget
    A->>P: what we know so far
    P->>V: read_bill_photo, scan_roof_photos
    V-->>P: units, history, phase, obstacles
    alt something important is missing
        P-->>U: ask_user ("Is your meter 3-phase?")
        U->>A: answer
        A->>P: continue
    end
    P->>E: solar data, shading, load, rules, scenarios
    E-->>P: 6 options with cost, savings, payback
    A->>M: lookup_market (panels, inverter, battery)
    M-->>A: cleaned live prices
    P->>C: finalize_report (one-line summary)
    alt summary uses a number the engine didn't produce
        C-->>P: rejected, try again
    end
    C-->>U: report: best option, bill summary, prices, job sheet
```

The AI never invents numbers. It decides **what to do next** and reads photos. All money and energy math is plain TypeScript in `src/engine`, and the verifier checks the AI's summary against it.

## Run it

```bash
npm install
cp .env.example .env      # add GEMINI_API_KEY or ANTHROPIC_API_KEY
npm run dev               # http://localhost:3000
```

No key? It still runs with an offline planner, but it can't read photos or videos.

Users can also paste their own Gemini or Claude key in the app (Profile). It is only sent with their own requests and never saved.

### Test on your phone (same Wi-Fi)

Phones only allow GPS and the camera on `https`, so make a certificate for your laptop's Wi-Fi IP:

```bash
IP=$(ipconfig getifaddr en0)      # macOS
mkdir -p certificates
openssl req -x509 -newkey rsa:2048 -nodes -days 30 \
  -keyout certificates/lan-key.pem -out certificates/lan-cert.pem \
  -subj "/CN=SolarAI dev" -addext "subjectAltName=IP:$IP,DNS:localhost"

DEV_ORIGINS=$IP npx next dev -H 0.0.0.0 -p 3000 --experimental-https \
  --experimental-https-key certificates/lan-key.pem --experimental-https-cert certificates/lan-cert.pem
```

Open `https://<your-ip>:3000` on the phone and accept the warning.

Demo tip: open `/?reset=1` to wipe everything the app remembers on that device.

## Checks

```bash
npm run typecheck
npm run lint
npm test
```

## Folders

| Folder | What's in it |
|---|---|
| `src/components` | The app screens and tabs |
| `src/app/api` | Server routes |
| `src/agent` | Audit agent, its tools, vision readers, report |
| `src/engine` | Tariffs, NEPRA rules, sizing, payback, bill summary, verifier |
| `src/sources` | Sun data, marketplaces, shops |
| `src/llm` | Gemini and Claude clients |
| `src/db` | Firestore, local file or memory storage |
| `data` | 2026 tariffs, appliance table, price snapshot |
| `tests` | Unit and agent tests |

## Built with

Next.js 16, React, Tailwind, Zod, Gemini / Claude, Leaflet + OpenStreetMap. Set up for Google Cloud Run (Dockerfile) with Firestore.
