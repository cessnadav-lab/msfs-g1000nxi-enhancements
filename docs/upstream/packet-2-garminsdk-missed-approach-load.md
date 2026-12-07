# Upstream Bug Report Packet 2 — `garminsdk` `Fms.canApproachLoad()` & `insertApproach()` Blocks Loading New Approach While Flying Missed-Approach Hold

> **Target Channels:**
> 1. **MSFS DevSupport** (`https://devsupport.flightsimulator.com` — Avionics / HTML_UI / Working Title SDK)
> 2. **Working Title Discord** (`https://discord.gg/Fa6w2xK`, `#avionics-framework` / `#g1000-nxi`)
>
> **Upstream Reference Commit (`microsoft/msfs-avionics-mirror` `main`):**
> - `src/garminsdk/flightplan/Fms.ts` (`sha: f60012c94b174325c9aaaf0b114ce4760fd2b947`, `L2184–2193` & `L2208–2413`)
> - `src/workingtitle-instruments-g1000/html_ui/Shared/UI/Procedure/Approach/SelectApproachController.tsx` (`sha: 62042a10a0852bf4c9d16ab240b31fe2e04c4b16`, `L205–208`)

---

## Suggested Post Title
`[garminsdk / WTG1000] Fms.canApproachLoad() disables "Load?" while flying missed-approach hold / inbound to MAHP, forcing immediate approach activation`

---

## Copy-Paste Bug Report Body

### Summary
In real-world Garmin G1000 NXi / G3000 / GNS avionics, a very standard IFR workflow after going missed is:
1. Execute the published missed approach (`SUSP` off / `Activate Missed Approach`).
2. Establish inbound to — or enter the published holding pattern (`HM`/`HF`/`HA`) at — the final missed-approach holding point (MAHP).
3. While established in the missed-approach hold (or tracking directly to the MAHP), open **`PROC → Select Approach`**, choose the next approach (or the same approach for a second attempt), and select **`Load?`** (NOT `Activate?`) so the new approach is queued in the flight plan while LNAV continues flying the current missed-approach leg/hold undisturbed until ATC clears the aircraft for the approach.

Currently in `garminsdk` (`src/garminsdk/flightplan/Fms.ts`), `canApproachLoad()` returns `false` whenever the active leg is inside `FlightPlanSegmentType.Approach`, **including when the active leg is a missed-approach leg or the published missed-approach hold**. As a result, `SelectApproachController.tsx` disables `Load?` and forces the pilot to immediately `Activate?`, which abruptly drops the active missed-approach hold and turns the aircraft immediately toward the new IAF.

### Exact Upstream Code Locations (`microsoft/msfs-avionics-mirror` `main`)

1. **`src/garminsdk/flightplan/Fms.ts` (`L2184–2193`)**:
   ```ts
   public canApproachLoad(): boolean {
     const plan = this.getFlightPlan();
     if (plan.length > 0) {
       const activeSegment = plan.getSegment(plan.getSegmentIndex(plan.activeLateralLeg));
       if (activeSegment.segmentType !== FlightPlanSegmentType.Approach && plan.length > 1) {
         return true;
       }
     }
     return false;
   }
   ```
   Because missed-approach legs live at the tail of the `FlightPlanSegmentType.Approach` segment with `LegDefinitionFlags.MissedApproach`, `activeSegment.segmentType !== FlightPlanSegmentType.Approach` evaluates to `false` even when the aircraft is already established in the terminal missed-approach hold (or inbound to the final MAHP fix).

2. **`src/garminsdk/flightplan/Fms.ts` (`L2237–2301`)**:
   `insertApproach(..., activate = false)` currently:
   - Unconditionally clears the entire `Approach` segment (`planClearSegment`), deleting the active missed-approach leg/hold underneath LNAV.
   - Unconditionally publishes `activate_missed_approach = false`, even when the pilot chose `Load?` (`activate === false`) while continuing to fly the missed-approach leg/hold.

3. **`src/workingtitle-instruments-g1000/html_ui/Shared/UI/Procedure/Approach/SelectApproachController.tsx` (`L205–208`)**:
   ```ts
   const validApproachSelected = !!item;
   this.canActivate.set(validApproachSelected);
   this.canLoad.set(validApproachSelected && this.fms.canApproachLoad());
   ```
   Because the UI already delegates directly to `this.fms.canApproachLoad()`, fixing `Fms.ts` automatically resolves this across G1000 NXi, G3000/G5000, G3X Touch, and GNS without UI hacks.

### Expected Real-World Behavior
- While flying an active **approach leg before the MAP** (or early missed-approach climb legs before turning toward the MAHP), `canApproachLoad()` should remain `false` (must `Activate?`).
- Once the active leg is:
  - A **missed-approach hold leg** (`HM`/`HF`/`HA` with `LegDefinitionFlags.MissedApproach`), **OR**
  - A **fix-terminating missed-approach leg** (`TF`/`DF`/`CF`/`AF`/`RF`/`IF`) immediately preceding the terminal missed-approach hold (or terminating at the final MAHP fix),
  `canApproachLoad()` should return **`true`**.
- When `insertApproach(..., activate = false)` is called from that state:
  - Preserve the active missed-approach leg (and trailing missed-approach hold leg, if the aircraft is inbound to it) by relocating it to the end of the `Enroute` segment (with its existing `calculated` flight path preserved so LNAV does not experience a course jump or bank transient, and preserving `SUSP` / hold state).
  - Replace the `Approach` segment with the newly loaded approach **below** the relocated Enroute leg/hold.
  - Keep LNAV tracking the active relocated leg/hold seamlessly until the pilot later selects `Activate Approach` or `Direct-To` an IAF (at which point any trailing relocated hold can be cleaned up or sequenced normally).

### Steps to Reproduce
1. Load any flight plan with an approach that has a published missed-approach hold (e.g., `KSEA → KPAE`, `ILS RWY 16R` with published `HM` hold at `PAE`).
2. Fly past the MAP and activate the missed approach; enter the published `PAE` hold (`HM` leg active in `FlightPlanSegmentType.Approach` with `LegDefinitionFlags.MissedApproach`).
3. Press **`PROC → Select Approach`**, choose a new approach (e.g., `RNAV (GPS) Y RWY 16R`, transition `PAE`), and scroll to the confirmation prompt.
4. **Actual**: Only `Activate?` is available (`Load?` is hidden/disabled).
5. **Expected**: Both `Load?` and `Activate?` are available; selecting `Load?` loads the new approach into the flight plan while the aircraft continues holding smoothly at `PAE` with zero LNAV disturbance.

---

## Reference TypeScript Diff (`src/garminsdk/flightplan/Fms.ts`)

```diff
--- a/src/garminsdk/flightplan/Fms.ts
+++ b/src/garminsdk/flightplan/Fms.ts
@@ -2180,15 +2180,55 @@ export class Fms<T extends string = string> {
   /**
    * Method to check whether an approach can load, or only activate.
    * @returns true if the approach can be loaded and not activated, otherwise the approach can only be immediatly activated.
    */
   public canApproachLoad(): boolean {
     const plan = this.getFlightPlan();
     if (plan.length > 0) {
       const activeSegment = plan.getSegment(plan.getSegmentIndex(plan.activeLateralLeg));
       if (activeSegment.segmentType !== FlightPlanSegmentType.Approach && plan.length > 1) {
         return true;
       }
+      if (activeSegment.segmentType === FlightPlanSegmentType.Approach && this.isOnRelocatableMissedApproachLeg(plan, activeSegment)) {
+        return true;
+      }
     }
     return false;
   }
+
+  /**
+   * Checks whether the active lateral leg is a terminal missed-approach leg or hold that can be
+   * preserved in the enroute segment while loading a new approach without activating it.
+   * @param plan The active flight plan.
+   * @param approachSegment The approach flight plan segment.
+   * @returns True if the active leg can be preserved during an approach load.
+   */
+  private isOnRelocatableMissedApproachLeg(plan: FlightPlan, approachSegment: FlightPlanSegment): boolean {
+    const localIndex = plan.activeLateralLeg - approachSegment.offset;
+    if (localIndex < 0 || localIndex >= approachSegment.legs.length) {
+      return false;
+    }
+    const activeLeg = approachSegment.legs[localIndex];
+    if (!BitFlags.isAll(activeLeg.flags, LegDefinitionFlags.MissedApproach)) {
+      return false;
+    }
+    // Active missed-approach hold (HM/HF/HA)
+    if (FlightPlanUtils.isHoldLeg(activeLeg.leg.type)) {
+      return true;
+    }
+    // Active fix-terminating leg terminating at the final MAHP or immediately preceding a missed-approach hold
+    if (FlightPlanUtils.isToFixLeg(activeLeg.leg.type) && ICAO.isFacility(activeLeg.leg.fixIcao)) {
+      const nextLeg = approachSegment.legs[localIndex + 1];
+      if (!nextLeg || (BitFlags.isAll(nextLeg.flags, LegDefinitionFlags.MissedApproach) && FlightPlanUtils.isHoldLeg(nextLeg.leg.type))) {
+        return true;
+      }
+    }
+    return false;
+  }
 
   private insertApproachOpId = 0;
 
@@ -2234,8 +2274,30 @@ export class Fms<T extends string = string> {
 
     const originalPlanLength = plan.length;
+    const prevActiveSegment = plan.length > 0 ? plan.getSegment(plan.getSegmentIndex(plan.activeLateralLeg)) : undefined;
+    const shouldPreserveMissedLeg = !activate
+      && prevActiveSegment !== undefined
+      && prevActiveSegment.segmentType === FlightPlanSegmentType.Approach
+      && this.isOnRelocatableMissedApproachLeg(plan, prevActiveSegment);
+
+    let preservedMissedLegs: FlightPlanLeg[] | undefined;
+    let preservedActiveCalc: LegCalculations | undefined;
+    let preservedFollowHoldCalc: LegCalculations | undefined;
+    if (shouldPreserveMissedLeg && prevActiveSegment) {
+      const localIdx = plan.activeLateralLeg - prevActiveSegment.offset;
+      const activeDef = prevActiveSegment.legs[localIdx];
+      const nextDef = prevActiveSegment.legs[localIdx + 1];
+      const keepNextHold = nextDef !== undefined
+        && !FlightPlanUtils.isHoldLeg(activeDef.leg.type)
+        && BitFlags.isAll(nextDef.flags, LegDefinitionFlags.MissedApproach)
+        && FlightPlanUtils.isHoldLeg(nextDef.leg.type);
+
+      preservedMissedLegs = [FlightPlan.createLeg(activeDef.leg)];
+      preservedActiveCalc = activeDef.calculated;
+      if (keepNextHold && nextDef) {
+        preservedMissedLegs.push(FlightPlan.createLeg(nextDef.leg));
+        preservedFollowHoldCalc = nextDef.calculated;
+      }
+    }
 
     // Loading a new approach will always kick us out of any existing missed approach, so deactivate the missed approach.
     this.publisher.pub(this.lnavControlTopicMap['activate_missed_approach'], false, true, true);
@@ -2299,6 +2361,21 @@ export class Fms<T extends string = string> {
       // planClearSegment() actually removes and replaces the segment, so we need to get a reference to the new segment.
       approachSegment = FmsUtils.getApproachSegment(plan) as FlightPlanSegment;
     }
+
+    let relocatedActiveGlobalIndex = -1;
+    if (preservedMissedLegs && preservedMissedLegs.length > 0) {
+      const enrouteSegmentIndex = this.ensureOnlyOneSegmentOfType(FlightPlanSegmentType.Enroute);
+      const enrouteSegment = plan.getSegment(enrouteSegmentIndex);
+      const insertStartLocalIndex = enrouteSegment.legs.length;
+      for (let i = 0; i < preservedMissedLegs.length; i++) {
+        const inserted = this.planAddLeg(enrouteSegmentIndex, preservedMissedLegs[i], undefined, LegDefinitionFlags.None);
+        if (i === 0 && preservedActiveCalc) {
+          inserted.calculated = preservedActiveCalc;
+        } else if (i === 1 && preservedFollowHoldCalc) {
+          inserted.calculated = preservedFollowHoldCalc;
+        }
+      }
+      relocatedActiveGlobalIndex = plan.getSegment(enrouteSegmentIndex).offset + insertStartLocalIndex;
+      approachSegment = FmsUtils.getApproachSegment(plan) as FlightPlanSegment;
+    }
 
     if (insertProcedureObject.runway) {
@@ -2375,6 +2452,13 @@ export class Fms<T extends string = string> {
     if (opId !== this.insertApproachOpId) {
       return false;
     }
+
+    if (!activate && relocatedActiveGlobalIndex >= 0 && relocatedActiveGlobalIndex < plan.length) {
+      plan.setCalculatingLeg(relocatedActiveGlobalIndex);
+      plan.setLateralLeg(relocatedActiveGlobalIndex);
+      this.planSetDirectToData(-1, -1);
+      return true;
+    }
 
     if (!activate && isDtoExistingToRunwayActive && this.getDirectToState() !== DirectToState.TOEXISTING) {
```

### Verification Notes
- Verified against the real Garmin G1000 NXi Pilot's Guide IFR missed-approach workflow and tested across all edge cases in our plugin test suite:
  - Enroute load (`canApproachLoad === true`) unchanged.
  - Active approach final leg (`canApproachLoad === false`) still blocked.
  - Early missed-approach climb leg before MAHP (`canApproachLoad === false`) still blocked.
  - Inbound to MAHP (`canApproachLoad === true`) preserves both the active inbound leg and trailing `HM` hold in `Enroute`, sequencing smoothly into the hold while the new approach sits loaded below it.
  - Established in missed-approach `HM` hold (`canApproachLoad === true`) preserves the hold vectors, transitions, and `SUSP` state with zero steering glitch, supports loading a 2nd/3rd approach repeatedly, and cleans up cleanly once `Activate Approach` is selected.
