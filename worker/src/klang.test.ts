import { test } from "node:test";
import assert from "node:assert/strict";
import { klang, klingtWie } from "./klang.ts";

const SENDER = ["SWR3", "Antenne Bayern", "Bayern 3", "1LIVE", "Rock Antenne", "Deutschlandfunk", "BR Heimat", "HR3", "NDR 2", "WDR 3", "antenne 1", "Cosmo"];
test("Klang: zerlegte und halb gehörte Namen finden ihren Sender", () => {
  for (const [gehoert, sender] of [["Eier und drei.", "Bayern 3"], ["Bayern drei", "Bayern 3"], ["Anden Bayern.", "Antenne Bayern"], ["Rocken Tenne", "Rock Antenne"], ["Einslive", "1LIVE"],
    ["Es wer drei.", "SWR3"], ["Deutschland Funk", "Deutschlandfunk"], ["NDR zwei", "NDR 2"]]) assert.equal(klingtWie(gehoert, SENDER, (x) => x), sender, gehoert);
});
test("Klang: ein anderer Satz ist kein Sender", () => {
  for (const satz of ["Eier und Milch.", "Schreib Eier auf die Einkaufsliste.", "Dann lass es.", "Morgen um zehn Zahnarzt.", "Für die Eier.", "Ava Max", "X", "Ja.", ""]) assert.equal(klingtWie(satz, SENDER, (x) => x), null, satz);
});
test("Klang: Zahlen klingen wie ihr Wort", () => assert.equal(klang("Bayern 3"), klang("Bayern drei")));
