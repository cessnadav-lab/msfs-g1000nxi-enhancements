# Upstream Bug Report Packet 1 — MSFS 2024 Beechcraft Baron G58 Missing EIS `Lean` and `System` Pages

> **Target Channels:**
> 1. **MSFS Official Forums — Bug Reporting Hub → Aircraft & Systems** *(primary — feeds directly into Microsoft/Asobo/Working Title internal tracker)*
> 2. **Working Title Discord** (`#g1000-nxi`) — concise follow-up link to the forum thread

---

## Suggested Forum Post Title
`[MSFS 2024] Beechcraft Baron G58 G1000 NXi: EIS LEAN and SYSTEM softkeys are greyed out and non-functional (missing <LeanPage> and <SystemPage> in panel.xml)`

---

## Copy-Paste Bug Report Body

### Description
In **MSFS 2024**, the default **Beechcraft Baron G58** (`Beech Baron G58 Private Charter`, `ATC MODEL = TT:ATCCOM.AC_MODEL_BE58.0.text`, running `WTG1000v2`) has a working `ENGINE` softkey on the MFD, but both the **`LEAN`** and **`SYSTEM`** softkeys are permanently greyed out and non-functional.

In **MSFS 2020**, both `LEAN` (twin 6-cylinder EGT/CHT with `Assist` and `CYL SLCT`) and `SYSTEM` (Oil Temp/Press, Fuel Qty, Fuel Calc totalizer with `RST Fuel` / `GAL REM`, and Electrical) are fully operational on the Baron G58.

### Steps to Reproduce
1. Load into **MSFS 2024** with the default **Beechcraft Baron G58** (any livery/variant).
2. Power on the avionics and look at the MFD softkey bar.
3. Press **`ENGINE`** (`SK1`).
4. Observe **`LEAN`** (`SK2`) and **`SYSTEM`** (`SK3`) are greyed out (`softkey-disabled`) and cannot be selected.

### Root Cause
Inspecting the live MSFS 2024 Baron G58 `panel.xml` `<EngineDisplay>` section via CoherentGT shows that it only defines 8 flat legacy `<Gauge>` tags directly under `<EngineDisplay>` (`Piston_ManifoldGauge`, `Piston_RPMGauge`, `Piston_FuelFlow`, `Piston_CylinderHeadTemp`, `Piston_OilTempGauge`, `Piston_OilPressGauge`, `Piston_AlternatorLoad`, `Piston_FuelGauge`) and completely omits `<LeanPage>` and `<SystemPage>`:

- Because `airframeOptions.gaugeConfig.leanPage` and `airframeOptions.gaugeConfig.systemPage` are `undefined`, `WTG1000v2`'s `EngineMenu` explicitly disables both softkeys (`config.leanPage ? false : true` and `config.systemPage ? false : true`).
- Meanwhile, `WTG1000v2/mfd/mfd.js` already ships the full native `CylinderTempGaugeTwin` (`<Type>TwinCylinder</Type>`), `LeanMenu` (`CYL SLCT` / `Assist`), `SystemMenu` (`RST Fuel` / `GAL REM`), and `FuelRemMenu` components.

### Verified MSFS 2024 Baron G58 SimVar Notes
Live verification on the MSFS 2024 Baron G58 confirms:
- **EGT / CHT**: `GENERAL ENG EXHAUST GAS TEMPERATURE:1/2` (`farenheit`) and `ENG CYLINDER HEAD TEMPERATURE:1/2` (`farenheit`) drive `TwinCylinder` with live L/R per-cylinder peaking (`Assist` / `ΔPEAK °F`) and `CYL SLCT` cycling.
- **Electrical**: `ELECTRICAL BUS AMPS:1/2` (`amps`, ~38–48 A) and `ELECTRICAL BATTERY VOLTAGE:1/2` (`volts`, ~24.8–28 V) return accurate live telemetry. *(Note: `ELECTRICAL MAIN BUS VOLTAGE:1` returns `0` and `ELECTRICAL BUS VOLTAGE:1` returns `42` on this airframe, so `ELECTRICAL BATTERY VOLTAGE:1/2` should be used.)*
- **Usable Fuel**: `FUEL TOTAL CAPACITY = 200`, `UNUSABLE FUEL TOTAL QUANTITY = 6` → **`194 GAL` full usable** (**`136 GAL`** to tabs). If `FuelRemMenu` supports per-aircraft presets, Baron G58 presets should be **`136 GAL`** and **`194 GAL`** rather than the default C172 `35 / 53 GAL`.

---

## Verified Reference `panel.xml` Addition (`<EngineDisplay>`)

Wrapping the existing 8 gauges in `<EnginePage>...</EnginePage>` and adding the following `<LeanPage>` and `<SystemPage>` blocks inside `<EngineDisplay>` restores full Baron G58 EIS functionality with zero overflow (`Lean` height `612 px`, `System` height `607 px` inside the `734 px` MFD viewport):

```xml
<EngineDisplay>
  <EnginePage>
    <!-- Existing 8 MSFS 2024 Baron G58 gauges unchanged:
         Piston_ManifoldGauge, Piston_RPMGauge, Piston_FuelFlow,
         Piston_CylinderHeadTemp, Piston_OilTempGauge, Piston_OilPressGauge,
         Piston_AlternatorLoad, Piston_FuelGauge -->
  </EnginePage>

  <LeanPage>
    <Gauge>
      <Type>DoubleVertical</Type>
      <Style><Height>70</Height></Style>
      <ID>Piston_ManifoldGauge</ID>
      <Title>MAN</Title>
      <Unit/>
      <Minimum>10</Minimum>
      <Maximum>35</Maximum>
      <Value><Simvar name="ENG MANIFOLD PRESSURE:1" unit="inHg"/></Value>
      <Value2><Simvar name="ENG MANIFOLD PRESSURE:2" unit="inHg"/></Value2>
      <ColorZone><Color>white</Color><Begin>10</Begin><End>15</End></ColorZone>
      <ColorZone><Color>green</Color><Begin>15</Begin><End>29.6</End></ColorZone>
      <ColorZone><Color>white</Color><Begin>29.6</Begin><End>35</End></ColorZone>
      <GraduationLength text="False">5</GraduationLength>
    </Gauge>

    <Gauge>
      <Type>DoubleVertical</Type>
      <Style><Height>70</Height><TextIncrement>10</TextIncrement></Style>
      <ID>Piston_RPMGauge</ID>
      <Title/>
      <Unit>RPM</Unit>
      <Minimum>0</Minimum>
      <Maximum>3000</Maximum>
      <Value><Simvar name="PROP RPM:1" unit="rpm"/></Value>
      <Value2><Simvar name="PROP RPM:2" unit="rpm"/></Value2>
      <ColorZone><Color>white</Color><Begin>0</Begin><End>1800</End></ColorZone>
      <ColorZone><Color>green</Color><Begin>1800</Begin><End>2700</End></ColorZone>
      <ColorZone><Color>red</Color><Begin>2700</Begin><End>3000</End></ColorZone>
      <GraduationLength text="False">500</GraduationLength>
    </Gauge>

    <Gauge>
      <Type>DoubleHorizontal</Type>
      <ID>Piston_FuelFlow</ID>
      <Title>FFLOW GPH</Title>
      <Unit/>
      <CursorText>L</CursorText>
      <CursorText2>R</CursorText2>
      <Minimum>0</Minimum>
      <Maximum>30</Maximum>
      <Value><Simvar name="ENG FUEL FLOW GPH:1" unit="gallons per hour"/></Value>
      <Value2><Simvar name="ENG FUEL FLOW GPH:2" unit="gallons per hour"/></Value2>
      <ColorZone><Color>green</Color><Begin>3</Begin><End>27.4</End></ColorZone>
      <ColorZone><Color>red</Color><Begin>27.4</Begin><End>30</End></ColorZone>
      <GraduationLength text="False">5</GraduationLength>
    </Gauge>

    <Gauge>
      <Type>TwinCylinder</Type>
      <ID>G58_Twin_EGT</ID>
      <Title>EGT</Title>
      <Unit>°F</Unit>
      <Rows>13</Rows>
      <Columns>6</Columns>
      <Minimum>1000</Minimum>
      <Maximum>1600</Maximum>
      <TempOrder>1,4,2,5,3,6</TempOrder>
      <Value><Simvar name="GENERAL ENG EXHAUST GAS TEMPERATURE:1" unit="farenheit"/></Value>
      <Value2><Simvar name="GENERAL ENG EXHAUST GAS TEMPERATURE:2" unit="farenheit"/></Value2>
      <Style><ShowPeak>True</ShowPeak><TextIncrement>5</TextIncrement></Style>
    </Gauge>

    <Gauge>
      <Type>TwinCylinder</Type>
      <ID>G58_Twin_CHT</ID>
      <Title>CHT</Title>
      <Unit>°F</Unit>
      <Rows>13</Rows>
      <Columns>6</Columns>
      <Minimum>200</Minimum>
      <Maximum>500</Maximum>
      <TempOrder>1,4,2,5,3,6</TempOrder>
      <Value><Simvar name="ENG CYLINDER HEAD TEMPERATURE:1" unit="farenheit"/></Value>
      <Value2><Simvar name="ENG CYLINDER HEAD TEMPERATURE:2" unit="farenheit"/></Value2>
      <Style><ShowRedline>True</ShowRedline><TextIncrement>5</TextIncrement></Style>
    </Gauge>
  </LeanPage>

  <SystemPage>
    <Gauge>
      <Type>DoubleVertical</Type>
      <Style><Height>70</Height></Style>
      <ID>Piston_ManifoldGauge</ID>
      <Title>MAN</Title>
      <Unit/>
      <Minimum>10</Minimum>
      <Maximum>35</Maximum>
      <Value><Simvar name="ENG MANIFOLD PRESSURE:1" unit="inHg"/></Value>
      <Value2><Simvar name="ENG MANIFOLD PRESSURE:2" unit="inHg"/></Value2>
      <ColorZone><Color>white</Color><Begin>10</Begin><End>15</End></ColorZone>
      <ColorZone><Color>green</Color><Begin>15</Begin><End>29.6</End></ColorZone>
      <ColorZone><Color>white</Color><Begin>29.6</Begin><End>35</End></ColorZone>
      <GraduationLength text="False">5</GraduationLength>
    </Gauge>

    <Gauge>
      <Type>DoubleVertical</Type>
      <Style><Height>70</Height><TextIncrement>10</TextIncrement></Style>
      <ID>Piston_RPMGauge</ID>
      <Title/>
      <Unit>RPM</Unit>
      <Minimum>0</Minimum>
      <Maximum>3000</Maximum>
      <Value><Simvar name="PROP RPM:1" unit="rpm"/></Value>
      <Value2><Simvar name="PROP RPM:2" unit="rpm"/></Value2>
      <ColorZone><Color>white</Color><Begin>0</Begin><End>1800</End></ColorZone>
      <ColorZone><Color>green</Color><Begin>1800</Begin><End>2700</End></ColorZone>
      <ColorZone><Color>red</Color><Begin>2700</Begin><End>3000</End></ColorZone>
      <GraduationLength text="False">500</GraduationLength>
    </Gauge>

    <Text><Style><Margins><Top>6</Top></Margins></Style><Left>-------</Left><Center>System</Center><Right>-------</Right></Text>
    <Text><Left><ToFixed precision="0"><Simvar name="GENERAL ENG OIL TEMPERATURE:1" unit="celsius"/></ToFixed></Left><Center>OIL °C</Center><Right><ToFixed precision="0"><Simvar name="GENERAL ENG OIL TEMPERATURE:2" unit="celsius"/></ToFixed></Right></Text>
    <Text><Left><ToFixed precision="0"><Simvar name="GENERAL ENG OIL PRESSURE:1" unit="psi"/></ToFixed></Left><Center>OIL PSI</Center><Right><ToFixed precision="0"><Simvar name="GENERAL ENG OIL PRESSURE:2" unit="psi"/></ToFixed></Right></Text>
    <Text><Left><ToFixed precision="1"><Simvar name="FUEL LEFT QUANTITY" unit="gallons"/></ToFixed></Left><Center>FUEL GAL</Center><Right><ToFixed precision="1"><Simvar name="FUEL RIGHT QUANTITY" unit="gallons"/></ToFixed></Right></Text>

    <Text><Style><Margins><Top>6</Top></Margins></Style><Left>-----</Left><Center>Fuel Calc</Center><Right>-----</Right></Text>
    <Text><Left>FFlow GPH</Left><Right><ToFixed precision="1"><Add><Simvar name="ENG FUEL FLOW GPH:1" unit="gallons per hour"/><Simvar name="ENG FUEL FLOW GPH:2" unit="gallons per hour"/></Add></ToFixed></Right></Text>
    <Text><Left>Gal Rem</Left><Right><ToFixed precision="1"><Simvar name="L:WT1000_Fuel_GalRemaining" unit="gallon"/></ToFixed></Right></Text>
    <Text><Left>Gal Used</Left><Right><ToFixed precision="1"><Simvar name="L:WT1000_Fuel_GalBurned" unit="gallon"/></ToFixed></Right></Text>
    <Text>
      <Left>Endur</Left>
      <Right>
        <If>
          <Condition><Greater><Add><Simvar name="ENG FUEL FLOW GPH:1" unit="gallons per hour"/><Simvar name="ENG FUEL FLOW GPH:2" unit="gallons per hour"/></Add><Constant>0.2</Constant></Greater></Condition>
          <Then><Add><ToFixed precision="1"><Divide><Simvar name="L:WT1000_Fuel_GalRemaining" unit="gallon"/><Add><Simvar name="ENG FUEL FLOW GPH:1" unit="gallons per hour"/><Simvar name="ENG FUEL FLOW GPH:2" unit="gallons per hour"/></Add></Divide></ToFixed><Constant>h</Constant></Add></Then>
          <Else><Constant>---</Constant></Else>
        </If>
      </Right>
    </Text>
    <Text>
      <Left>Range NM</Left>
      <Right>
        <If>
          <Condition><Greater><Add><Simvar name="ENG FUEL FLOW GPH:1" unit="gallons per hour"/><Simvar name="ENG FUEL FLOW GPH:2" unit="gallons per hour"/></Add><Constant>0.2</Constant></Greater></Condition>
          <Then><ToFixed precision="0"><Multiply><Simvar name="GROUND VELOCITY" unit="knots"/><Divide><Simvar name="L:WT1000_Fuel_GalRemaining" unit="gallon"/><Add><Simvar name="ENG FUEL FLOW GPH:1" unit="gallons per hour"/><Simvar name="ENG FUEL FLOW GPH:2" unit="gallons per hour"/></Add></Divide></Multiply></ToFixed></Then>
          <Else><Constant>---</Constant></Else>
        </If>
      </Right>
    </Text>

    <Text><Style><Margins><Top>6</Top></Margins></Style><Left>-----</Left><Center>Electrical</Center><Right>-----</Right></Text>
    <Text><Left><ToFixed precision="0"><Simvar name="ELECTRICAL BUS AMPS:1" unit="amps"/></ToFixed></Left><Center>ALT LOAD</Center><Right><ToFixed precision="0"><Simvar name="ELECTRICAL BUS AMPS:2" unit="amps"/></ToFixed></Right></Text>
    <Text><Left><ToFixed precision="1"><Simvar name="ELECTRICAL BATTERY VOLTAGE:1" unit="volts"/></ToFixed></Left><Center>VOLTS</Center><Right><ToFixed precision="1"><Simvar name="ELECTRICAL BATTERY VOLTAGE:2" unit="volts"/></ToFixed></Right></Text>
  </SystemPage>
</EngineDisplay>
```
