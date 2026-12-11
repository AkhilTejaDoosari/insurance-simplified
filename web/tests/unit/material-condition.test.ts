import { describe, expect, it } from "vitest";
import { materiality } from "@/scripts/shown-conditions/material";

const shown = { column: "In-Network Provider (You will pay the least)", label: "Specialist visit", value: "$40 per visit" };

describe("step B: material vs not material conditions (made-up wording)", () => {
  it("limits, authorization, waiting periods, person bands, exclusions, deductible rules are material", () => {
    for (const [c, rule] of [
      ["limited to 20 visits per Policy Year", "number"],
      ["Prior authorization required", "authorization"],
      ["after a waiting period", "waiting"],
      ["for dependent children", "person"],
      ["Cosmetic surgery is not covered", "exclusion"],
      ["deductible does not apply", "exclusion"],
      ["Out-of-network care", "network"],
    ] as const)
      expect(materiality(c, shown), c).toEqual({ material: true, rule });
  });
  it("a repeat of the shown column, network or label, or formatting, is not material", () => {
    expect(materiality("In-Network Provider", shown)).toEqual({ material: false, rule: "repeats_shown" });
    expect(materiality("Specialist visit", shown)).toEqual({ material: false, rule: "repeats_shown" });
    expect(materiality("network provider", { ...shown, column: "Preferred Network" })).toEqual({ material: false, rule: "network_repeat" });
    expect(materiality(" - ", shown)).toEqual({ material: false, rule: "formatting" });
    expect(materiality("copay", shown)).toEqual({ material: false, rule: "formatting" });
  });
  it("a network restriction the shown column doesn't say is material; anything unknown is material", () => {
    expect(materiality("network provider", { ...shown, column: "Standard" })).toEqual({ material: true, rule: "network" });
    expect(materiality("Emergency transport by ground ambulance", shown)).toEqual({ material: true, rule: "default" });
  });
});

describe("step B: wording seen in SBC governing cells (made-up providers)", () => {
  it("preauthorized, waived, plural deductibles are rule-matched, not default", () => {
    for (const [c, rule] of [
      ["Services must be preauthorized by MadeUpCall.", "authorization"],
      ["Copay waived if admitted as an inpatient.", "exclusion"],
      ["You don't have to meet deductibles for specific services.", "exclusion"],
      ["You can see the specialist you choose without permission from this plan.", "authorization"],
    ] as const)
      expect(materiality(c, shown), c).toEqual({ material: true, rule });
  });
});
