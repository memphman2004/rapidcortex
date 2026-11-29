import { describe, expect, it } from "vitest";
import {
  isMarketingPublicPath,
  maybeRedirectAppHostAwayFromMarketing,
  maybeRedirectMarketingContactCard,
} from "@/lib/app-host-routing";
import { NextRequest } from "next/server";

function appRequest(path: string): NextRequest {
  return new NextRequest(new URL(`https://app.rapidcortex.us${path}`), {
    headers: { host: "app.rapidcortex.us" },
  });
}

describe("app-host-routing — public status", () => {
  it("keeps /status on the app host (not marketing www)", () => {
    expect(isMarketingPublicPath("/status")).toBe(false);
    expect(isMarketingPublicPath("/status/agency-slug")).toBe(false);
  });

  it("keeps public Clery crime log on the app host", () => {
    expect(isMarketingPublicPath("/crime-log/uga")).toBe(false);
    expect(maybeRedirectAppHostAwayFromMarketing(appRequest("/crime-log/uga"))).toBeNull();
  });

  it("does not redirect app /status to www", () => {
    expect(maybeRedirectAppHostAwayFromMarketing(appRequest("/status"))).toBeNull();
  });

  it("keeps NexCort Connect SMS self-service on the app host", () => {
    expect(isMarketingPublicPath("/call-assist/report/tok")).toBe(false);
    expect(maybeRedirectAppHostAwayFromMarketing(appRequest("/call-assist/report/tok"))).toBeNull();
  });

  it("keeps Translate officer deep links on the app host", () => {
    expect(isMarketingPublicPath("/translate/xlat_abc")).toBe(false);
    expect(maybeRedirectAppHostAwayFromMarketing(appRequest("/translate/xlat_abc"))).toBeNull();
  });

  it("keeps Pre-Arrival caller SMS links on the app host", () => {
    expect(isMarketingPublicPath("/pre-arrival/tok")).toBe(false);
    expect(isMarketingPublicPath("/pa/tok")).toBe(false);
    expect(maybeRedirectAppHostAwayFromMarketing(appRequest("/pre-arrival/tok"))).toBeNull();
    expect(maybeRedirectAppHostAwayFromMarketing(appRequest("/pa/tok"))).toBeNull();
  });

  it("keeps caller live-video SMS links on the app host", () => {
    expect(isMarketingPublicPath("/media/live/tok")).toBe(false);
    expect(isMarketingPublicPath("/media/upload/tok")).toBe(false);
    expect(maybeRedirectAppHostAwayFromMarketing(appRequest("/media/live/tok"))).toBeNull();
  });

  it("still redirects true marketing paths to www", () => {
    const res = maybeRedirectAppHostAwayFromMarketing(appRequest("/about"));
    expect(res?.status).toBe(307);
    expect(res?.headers.get("location")).toContain("www.rapidcortex.us/about");
  });

  it("keeps vertical onboarding wizards on the app host", () => {
    expect(isMarketingPublicPath("/onboarding/campus/intake")).toBe(false);
    expect(isMarketingPublicPath("/onboarding/venue/intake")).toBe(false);
    expect(isMarketingPublicPath("/onboarding/transit/intake")).toBe(false);
    expect(isMarketingPublicPath("/onboarding/checklist/campus")).toBe(false);
    expect(maybeRedirectAppHostAwayFromMarketing(appRequest("/onboarding/campus/intake"))).toBeNull();
  });

  it("keeps QR Guest Assist on the app host", () => {
    expect(isMarketingPublicPath("/rc-guest-assist.html")).toBe(false);
    expect(maybeRedirectAppHostAwayFromMarketing(appRequest("/rc-guest-assist.html"))).toBeNull();
  });

  it("keeps sales contractor portal + ROI + free register on the app host", () => {
    expect(isMarketingPublicPath("/sales")).toBe(false);
    expect(isMarketingPublicPath("/sales/anything")).toBe(false);
    expect(isMarketingPublicPath("/roi/tok")).toBe(false);
    expect(isMarketingPublicPath("/register/free")).toBe(false);
    expect(maybeRedirectAppHostAwayFromMarketing(appRequest("/sales"))).toBeNull();
    expect(maybeRedirectAppHostAwayFromMarketing(appRequest("/roi/abc"))).toBeNull();
    expect(maybeRedirectAppHostAwayFromMarketing(appRequest("/register/free"))).toBeNull();
  });

  it("sends marketing-host contact cards to the app and leaves the app host alone", () => {
    const nfc = new NextRequest(new URL("https://www.nexcortiq.us/c/card-1?src=nfc"), {
      headers: { host: "www.nexcortiq.us" },
    });
    const sent = maybeRedirectMarketingContactCard(nfc);
    expect(sent?.status).toBe(302);
    expect(sent?.headers.get("location")).toBe("https://app.rapidcortex.us/c/card-1?src=nfc");

    const page = new NextRequest(new URL("https://nexcortiq.us/card/ada"), {
      headers: { host: "nexcortiq.us" },
    });
    expect(maybeRedirectMarketingContactCard(page)?.headers.get("location")).toBe("https://app.rapidcortex.us/card/ada");

    const contact = new NextRequest(new URL("https://www.nexcortiq.us/contact"), {
      headers: { host: "www.nexcortiq.us" },
    });
    expect(maybeRedirectMarketingContactCard(contact)).toBeNull();
    expect(maybeRedirectMarketingContactCard(appRequest("/c/card-1"))).toBeNull();
    expect(maybeRedirectMarketingContactCard(appRequest("/card/ada"))).toBeNull();
  });
});
