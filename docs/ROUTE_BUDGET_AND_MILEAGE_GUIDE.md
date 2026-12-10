# VahanLedger ERP — Round-Trip Route, Fuel, Toll & Trip Budget System Guide

This guide covers the **Route, Fuel, Toll & Trip Budget Planner** integrated across **Route & Fleet Map**, **LR List (Loading Register)**, **Vehicles Master**, **Other Masters (Stations, Terminals, Vehicle Types)**, and **Consignors/Consignees Master**.

---

## 1. Round-Trip & Unlimited Multi-Stop Route Planning
- **Auto-Fill from LR Selection**: Selecting any LR in the **Recent LRs** panel (or navigating from the LR List) automatically resolves its Loading (`From`) and Unloading (`To`) stations—including short Indian hub names like `Kandla`, `Padana`, `Bhatinda`, and `Panipat` as well as legacy numeric master IDs—fills the Route Stops sequence, and draws the route on Google Maps immediately.
- **Unlimited Multi-Station Stop Builder**:
  - Build routes with as many stops as needed (for example: `Kandla → Panipat → Bhatinda → Padana → Kandla`).
  - Use **+ Add Station / Stop**, per-row **Insert (`+`)**, **Move Up (`↑`) / Down (`↓`)**, **Remove (`×`)**, or one-click **Return to Origin**.
  - Pick stations directly from **ERP Station / Terminal Masters** or search any Indian location via Google Places autocomplete inside each stop field.
  - Toggle individual legs between **Loaded** (solid royal-blue line, uses Loaded KM/L) and **Empty** (dashed amber line, uses Empty KM/L), and review the **Leg-by-Leg Distance & Drive Time** strip alongside combined totals.
- **Quick Trip Modes**: **Back to Station** (default round-trip), **Custom Return**, **Backload Return** (dashed emerald line, uses Loaded KM/L), and **One-Way**.
- **Manual Override Fallback**: Both Loaded KM and Return KM accept inline manual overrides so operations are never blocked if map routing is unavailable.

---

## 2. Loaded & Empty Vehicle Mileage Master + AI Fuel Calculation
- **Vehicles Master (`VehiclesMasterView`)**: Save **Loaded Mileage (KM/L)**, **Empty Mileage (KM/L)**, and **Axle / NHAI Toll Category** (`lcv`, `2_axle`, `3_axle`, `4_6_axle`, `mav_7_plus`) per vehicle.
- **Vehicle Types Master (`OtherMastersView`)**: Configure default loaded/empty mileage and toll category per vehicle type for automatic inheritance.
- **AI Auto-Fetch (`POST /api/route-intel/ai-mileage`)**: Estimates realistic loaded & empty mileage based on vehicle type, rated capacity, and highway terrain, and displays the vehicle's **actual ERP Historical Average KM/L** computed from recorded diesel slips & odometer readings.
- **Diesel Formula**:
  - `Loaded Diesel (L) = Loaded KM ÷ Loaded Mileage (KM/L)`
  - `Return / Empty Diesel (L) = Empty KM ÷ Empty Mileage (KM/L) + Backload KM ÷ Loaded Mileage (KM/L)`
  - `Total Diesel Cost (₹) = (Loaded L + Return L) × Diesel Rate (₹/L)` (auto-defaults to the company's latest Diesel entry rate, editable or updated from live regional rates).

---

## 3. NHAI Toll Plazas (Standard & Multi-Stop) & Verified Route Caching
- **Resilient Toll & Route Intelligence (`POST /api/route-intel/ai-tolls-and-intel`)**: Supports both standard From→To routes and multi-stop routes (calculating NHAI toll plazas leg-by-leg across every segment of the journey). Uses a 3-tier resilient lookup pipeline (live Google Search grounding with automatic fallback to structured Gemini NHAI estimates) tailored to the vehicle's axle category.
- **Graceful Fallback & Manual Control**: If external toll lookup is unavailable, displays a clear notice with a **Retry Lookup** button without crashing and preserves manual editing of **Total Trip Toll / FASTag (₹)**.
- **Verified Cache (`POST /api/route-intel/cache`)**: Click **Save Verified Route & Toll** to persist standard or multi-stop corridors in `route_intelligence_cache`, update the linked LR's cached KM, and optionally sync standard corridors to **Route Benchmarks Master**.

---

## 4. Smart Terminal, Station & Consignee Location Mapping
- **Stations & Terminals (`OtherMastersView`)** and **Consignors/Consignees (`CustomersMasterView`)**: Store optional **Exact Map Address**, **Landmark**, **Latitude**, and **Longitude**, or click **AI Lookup Location** (`POST /api/route-intel/resolve-location`) to resolve exact coordinates/addresses automatically.
- **LR List Auto-KM (`LoadingRegisterPanel`, `POST /api/route-intel/batch-lr-km`)**: Automatically computes and caches Round-Trip KM on LR rows using `Terminal + From Station → Consignee + To Station → Return Station`, with a one-click **View on Map / Trip Budget** button on every row.

---

## 5. Owner Trip Budget & Decision Tools (`TripBudgetToolsPanel`)
1. **Trip Budget & Profit Calculator**: Combines Diesel + Toll/FASTag + Driver Salary/Bata + Misc/Border/Loading/Tyre Cost vs. Freight Revenue to show **Total Trip Budget**, **Expected Net Profit**, **Profit Margin (%)**, **Cost per KM**, and **Break-Even Freight Rate**.
2. **Freight Rate Quoting Tool ("Decide Rate Before Booking")**: Enter Payload (MT) and Desired Margin (%) to get **Recommended Quote Rate (₹/MT & Flat Trip)** and test party-offered rates against break-even before booking.
3. **Live Highway, Weather & Diesel Intelligence**: Displays major National Highways, traffic & weather summaries, heavy-vehicle no-entry advisories, en-route State/District diesel prices compared to your regular pump rate (with one-click **Use Rate**), and grounding source links.
4. **Planned Budget vs. Actual Expense Leak Detector (`GET /api/route-intel/lr-actuals/:lrId`)**: Side-by-side comparison of Planned vs. Actual Issued Diesel Litres/Cost and Planned vs. Actual Toll/FASTag & Other Expenses for linked LRs, flagging fuel leaks (>8% excess litres) and cost overruns (>10%).
5. **One-Click Driver / Supervisor Sheet**: **Copy WhatsApp Summary** and **Print Trip Budget** dispatch sheet with route legs, approved diesel litres, toll plaza list, driver bata, and sign-off lines.
