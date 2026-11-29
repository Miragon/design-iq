/**
 * The DMN fixtures the decision tests share: one table WITHOUT a DRD (how
 * decision tables are actually written in the wild), a two-step DRD with
 * modelled InputData whose second decision reads the first one's result, and
 * modelled InputData without a type, read by a number and a boolean column.
 */
import { type DerivedDecision, deriveDecision } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";

export function view(xml: string): DerivedDecision {
  const graph = extractModelGraph(".dmn", xml);
  if (!graph) throw new Error("fixture is not parseable");
  return deriveDecision(graph);
}

/** a single table, no InputData nodes — `kundentyp`/`bestellwert` are free */
export const RABATT = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_rabatt" name="Rabatt" namespace="http://bpmiq.dev/dmn/rabatt">
  <decision id="rabatt" name="Rabatt">
    <decisionTable id="DT_rabatt" hitPolicy="FIRST">
      <input id="Input_1" label="Kundentyp">
        <inputExpression id="IE_1" typeRef="string"><text>kundentyp</text></inputExpression>
      </input>
      <input id="Input_2" label="Bestellwert">
        <inputExpression id="IE_2" typeRef="number"><text>bestellwert</text></inputExpression>
      </input>
      <output id="Output_1" name="rabatt" typeRef="number" />
      <rule id="Rule_stamm_gross">
        <inputEntry id="e1"><text>"stamm"</text></inputEntry>
        <inputEntry id="e2"><text>&gt;= 500</text></inputEntry>
        <outputEntry id="e3"><text>10</text></outputEntry>
      </rule>
      <rule id="Rule_stamm">
        <inputEntry id="e4"><text>"stamm"</text></inputEntry>
        <inputEntry id="e5"><text>-</text></inputEntry>
        <outputEntry id="e6"><text>5</text></outputEntry>
      </rule>
      <rule id="Rule_neu">
        <inputEntry id="e7"><text>"neu"</text></inputEntry>
        <inputEntry id="e8"><text>-</text></inputEntry>
        <outputEntry id="e9"><text>0</text></outputEntry>
      </rule>
    </decisionTable>
  </decision>
</definitions>`;

/** two chained decisions over modelled InputData */
export const VERSAND = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_versand" name="Versand" namespace="http://bpmiq.dev/dmn/versand">
  <inputData id="InputData_land" name="Land"><variable id="v1" name="land" typeRef="string" /></inputData>
  <inputData id="InputData_gewicht" name="Gewicht"><variable id="v2" name="gewicht" typeRef="number" /></inputData>
  <decision id="zone" name="Versandzone">
    <variable id="v3" name="zone" typeRef="string" />
    <informationRequirement id="ir1"><requiredInput href="#InputData_land" /></informationRequirement>
    <decisionTable id="DT_zone" hitPolicy="UNIQUE">
      <input id="Input_land"><inputExpression id="IE_land" typeRef="string"><text>land</text></inputExpression></input>
      <output id="Output_zone" name="zone" typeRef="string" />
      <rule id="Rule_inland"><inputEntry id="z1"><text>"DE"</text></inputEntry><outputEntry id="z2"><text>"inland"</text></outputEntry></rule>
      <rule id="Rule_eu"><inputEntry id="z3"><text>"AT","CH"</text></inputEntry><outputEntry id="z4"><text>"eu"</text></outputEntry></rule>
    </decisionTable>
  </decision>
  <decision id="porto" name="Porto">
    <variable id="v4" name="porto" typeRef="number" />
    <informationRequirement id="ir2"><requiredDecision href="#zone" /></informationRequirement>
    <informationRequirement id="ir3"><requiredInput href="#InputData_gewicht" /></informationRequirement>
    <decisionTable id="DT_porto" hitPolicy="FIRST">
      <input id="Input_zone"><inputExpression id="IE_zone" typeRef="string"><text>zone</text></inputExpression></input>
      <input id="Input_gewicht"><inputExpression id="IE_gewicht" typeRef="number"><text>gewicht</text></inputExpression></input>
      <output id="Output_porto" name="porto" typeRef="number" />
      <rule id="Rule_inland_leicht">
        <inputEntry id="p1"><text>"inland"</text></inputEntry>
        <inputEntry id="p2"><text>&lt; 2</text></inputEntry>
        <outputEntry id="p3"><text>4.90</text></outputEntry>
      </rule>
      <rule id="Rule_inland_schwer">
        <inputEntry id="p4"><text>"inland"</text></inputEntry>
        <inputEntry id="p5"><text>-</text></inputEntry>
        <outputEntry id="p6"><text>7.90</text></outputEntry>
      </rule>
      <rule id="Rule_eu">
        <inputEntry id="p7"><text>"eu"</text></inputEntry>
        <inputEntry id="p8"><text>-</text></inputEntry>
        <outputEntry id="p9"><text>14.90</text></outputEntry>
      </rule>
    </decisionTable>
  </decision>
</definitions>`;

/** modelled InputData that declare no type (read as strings), in a number and
 *  a boolean column: each column has to read the value as its own typeRef */
export const FREIGABE = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_freigabe" name="Freigabe" namespace="http://bpmiq.dev/dmn/freigabe">
  <inputData id="InputData_betrag" name="Betrag"><variable id="v1" name="betrag" /></inputData>
  <inputData id="InputData_express" name="Express"><variable id="v2" name="express" /></inputData>
  <decision id="freigabe" name="Freigabe">
    <variable id="v3" name="freigabe" typeRef="string" />
    <informationRequirement id="ir1"><requiredInput href="#InputData_betrag" /></informationRequirement>
    <informationRequirement id="ir2"><requiredInput href="#InputData_express" /></informationRequirement>
    <decisionTable id="DT_freigabe" hitPolicy="FIRST">
      <input id="Input_betrag" label="Betrag"><inputExpression id="IE_betrag" typeRef="number"><text>betrag</text></inputExpression></input>
      <input id="Input_express" label="Express"><inputExpression id="IE_express" typeRef="boolean"><text>express</text></inputExpression></input>
      <output id="Output_freigabe" name="freigabe" typeRef="string" />
      <rule id="Rule_express">
        <inputEntry id="f1"><text>-</text></inputEntry>
        <inputEntry id="f2"><text>true</text></inputEntry>
        <outputEntry id="f3"><text>"sofort"</text></outputEntry>
      </rule>
      <rule id="Rule_gross">
        <inputEntry id="f4"><text>&gt;= 500</text></inputEntry>
        <inputEntry id="f5"><text>-</text></inputEntry>
        <outputEntry id="f6"><text>"pruefen"</text></outputEntry>
      </rule>
      <rule id="Rule_klein">
        <inputEntry id="f7"><text>&lt; 500</text></inputEntry>
        <inputEntry id="f8"><text>-</text></inputEntry>
        <outputEntry id="f9"><text>"automatisch"</text></outputEntry>
      </rule>
    </decisionTable>
  </decision>
</definitions>`;

const DMN_NS = `xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" namespace="http://designiq.dev/dmn/t20"`;

/** a literal expression on a free variable: no column says its type (review M10) */
export const PROVISION = `<?xml version="1.0" encoding="UTF-8"?>
<definitions ${DMN_NS} id="Definitions_provision" name="Provision">
  <decision id="provision" name="Provision">
    <variable id="v1" name="provision" typeRef="number" />
    <literalExpression id="L1"><text>orderValue * 0.1</text></literalExpression>
  </decision>
</definitions>`;

/** a column that computes from two free variables (review M10) */
export const GESAMT = `<?xml version="1.0" encoding="UTF-8"?>
<definitions ${DMN_NS} id="Definitions_gesamt" name="Gesamt">
  <decision id="groesse" name="Groesse">
    <variable id="v1" name="groesse" typeRef="string" />
    <decisionTable id="DT_groesse" hitPolicy="FIRST">
      <input id="Input_total" label="Total"><inputExpression id="IE_total" typeRef="number"><text>amount * quantity</text></inputExpression></input>
      <output id="Output_groesse" name="groesse" typeRef="string" />
      <rule id="Rule_gross"><inputEntry id="g1"><text>&gt;= 1000</text></inputEntry><outputEntry id="g2"><text>"gross"</text></outputEntry></rule>
      <rule id="Rule_klein"><inputEntry id="g3"><text>&lt; 1000</text></inputEntry><outputEntry id="g4"><text>"klein"</text></outputEntry></rule>
    </decisionTable>
  </decision>
</definitions>`;

/** modelled InputData of dmn-js's default type Any and of none, read by a literal expression */
export const ANY_INPUTS = `<?xml version="1.0" encoding="UTF-8"?>
<definitions ${DMN_NS} id="Definitions_any" name="Any">
  <inputData id="InputData_preis" name="Preis"><variable id="v1" name="preis" typeRef="Any" /></inputData>
  <inputData id="InputData_menge" name="Menge"><variable id="v2" name="menge" /></inputData>
  <decision id="summe" name="Summe">
    <variable id="v3" name="summe" typeRef="number" />
    <informationRequirement id="ir1"><requiredInput href="#InputData_preis" /></informationRequirement>
    <informationRequirement id="ir2"><requiredInput href="#InputData_menge" /></informationRequirement>
    <literalExpression id="L1"><text>if express then preis * menge + 5 else preis * menge</text></literalExpression>
  </decision>
</definitions>`;

/** a decision whose result is a date, a time, a date and time, a duration or a context (review M14) */
export const FRISTEN = `<?xml version="1.0" encoding="UTF-8"?>
<definitions ${DMN_NS} id="Definitions_fristen" name="Fristen">
  <decision id="frist" name="Frist">
    <variable id="v1" name="frist" typeRef="date" />
    <decisionTable id="DT_frist" hitPolicy="FIRST">
      <input id="Input_art" label="Art"><inputExpression id="IE_art" typeRef="string"><text>art</text></inputExpression></input>
      <output id="Output_frist" name="frist" />
      <rule id="Rule_datum"><inputEntry id="f1"><text>"datum"</text></inputEntry><outputEntry id="f2"><text>date("2024-03-01")</text></outputEntry></rule>
      <rule id="Rule_zeit"><inputEntry id="f3"><text>"zeit"</text></inputEntry><outputEntry id="f4"><text>time("10:15:00")</text></outputEntry></rule>
      <rule id="Rule_zeitpunkt"><inputEntry id="f5"><text>"zeitpunkt"</text></inputEntry><outputEntry id="f6"><text>date and time("2024-03-01T10:15:00@Europe/Berlin")</text></outputEntry></rule>
      <rule id="Rule_dauer"><inputEntry id="f7"><text>"dauer"</text></inputEntry><outputEntry id="f8"><text>duration("P1DT2H")</text></outputEntry></rule>
      <rule id="Rule_kontext"><inputEntry id="f9"><text>"kontext"</text></inputEntry><outputEntry id="f10"><text>{ab: date("2024-03-01"), fristen: [duration("P14D"), duration("P1M")]}</text></outputEntry></rule>
      <rule id="Rule_betrag"><inputEntry id="f11"><text>"betrag"</text></inputEntry><outputEntry id="f12"><text>0.1 + 0.2</text></outputEntry></rule>
    </decisionTable>
  </decision>
</definitions>`;

/** PRIORITY over allowed values with a comma in one of them (review L23) */
export const PRUEFUNG = `<?xml version="1.0" encoding="UTF-8"?>
<definitions ${DMN_NS} id="Definitions_pruefung" name="Pruefung">
  <decision id="pruefung" name="Pruefung">
    <variable id="v1" name="pruefung" typeRef="string" />
    <decisionTable id="DT_pruefung" hitPolicy="PRIORITY">
      <input id="Input_score" label="Score"><inputExpression id="IE_score" typeRef="number"><text>score</text></inputExpression></input>
      <output id="Output_pruefung" name="pruefung" typeRef="string"><outputValues id="OV"><text>"reject, block","review","approve"</text></outputValues></output>
      <rule id="Rule_approve"><inputEntry id="p1"><text>&gt; 50</text></inputEntry><outputEntry id="p2"><text>"approve"</text></outputEntry></rule>
      <rule id="Rule_reject"><inputEntry id="p3"><text>&gt; 70</text></inputEntry><outputEntry id="p4"><text>"reject, block"</text></outputEntry></rule>
    </decisionTable>
  </decision>
</definitions>`;

/** a chain whose result variable starts with a letter beyond ASCII (review L23) */
export const UEBERTRAG = `<?xml version="1.0" encoding="UTF-8"?>
<definitions ${DMN_NS} id="Definitions_uebertrag" name="Uebertrag">
  <decision id="uebertrag" name="Übertrag">
    <variable id="v1" name="Übertrag" typeRef="number" />
    <literalExpression id="L1"><text>1 + 2</text></literalExpression>
  </decision>
  <decision id="doppelt" name="Doppelt">
    <variable id="v2" name="doppelt" typeRef="number" />
    <informationRequirement id="ir1"><requiredDecision href="#uebertrag" /></informationRequirement>
    <literalExpression id="L2"><text>Übertrag * 2</text></literalExpression>
  </decision>
</definitions>`;

/**
 * Identifiers that spell a number and are strings all the same: a postal code
 * of an InputData of type Any read by a string column, and free variables
 * read only in an expression (a substring, a concatenation, starts with())
 */
export const KENNUNGEN = `<?xml version="1.0" encoding="UTF-8"?>
<definitions ${DMN_NS} id="Definitions_kennungen" name="Kennungen">
  <inputData id="InputData_plz" name="PLZ"><variable id="v0" name="plz" typeRef="Any" /></inputData>
  <decision id="ort" name="Ort">
    <variable id="v1" name="ort" typeRef="string" />
    <informationRequirement id="ir1"><requiredInput href="#InputData_plz" /></informationRequirement>
    <decisionTable id="DT_ort" hitPolicy="FIRST">
      <input id="Input_plz" label="PLZ"><inputExpression id="IE_plz" typeRef="string"><text>plz</text></inputExpression></input>
      <output id="Output_ort" name="ort" typeRef="string" />
      <rule id="Rule_dresden"><inputEntry id="o1"><text>"01067"</text></inputEntry><outputEntry id="o2"><text>"Dresden"</text></outputEntry></rule>
      <rule id="Rule_ort_sonst"><inputEntry id="o3"><text>-</text></inputEntry><outputEntry id="o4"><text>"sonst"</text></outputEntry></rule>
    </decisionTable>
  </decision>
  <decision id="leitregion" name="Leitregion">
    <variable id="v2" name="leitregion" typeRef="string" />
    <decisionTable id="DT_leitregion" hitPolicy="FIRST">
      <input id="Input_zone" label="Leitzone"><inputExpression id="IE_zone" typeRef="string"><text>substring(postleitzahl, 1, 1)</text></inputExpression></input>
      <output id="Output_leitregion" name="leitregion" typeRef="string" />
      <rule id="Rule_ost"><inputEntry id="l1"><text>"0"</text></inputEntry><outputEntry id="l2"><text>"Ost"</text></outputEntry></rule>
      <rule id="Rule_leitregion_sonst"><inputEntry id="l3"><text>-</text></inputEntry><outputEntry id="l4"><text>"sonst"</text></outputEntry></rule>
    </decisionTable>
  </decision>
  <decision id="kennung" name="Kennung">
    <variable id="v3" name="kennung" typeRef="string" />
    <literalExpression id="L1"><text>"Kundennummer " + kundennummer</text></literalExpression>
  </decision>
  <decision id="zone" name="Zone">
    <variable id="v4" name="zone" typeRef="string" />
    <literalExpression id="L2"><text>if starts with(postalCode, "8") then "south" else "north"</text></literalExpression>
  </decision>
</definitions>`;
