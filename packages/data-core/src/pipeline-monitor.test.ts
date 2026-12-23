import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sha256, stableStringify, writeJsonAtomic } from "./fs";
import { monitorSources, refreshSources } from "./pipeline";
import type { AcceptedBatch, SourceDocument, SourceFingerprint, SourceManifest } from "./schemas";

const temporaryRoots: string[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(
    temporaryRoots.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

const icsUrl = "https://official.example/th.ics";
const pdfUrl = "https://official.example/annual.pdf";
const lawUrl = "https://official.example/law.html";
const rule = {
  id: "new-year",
  names: { de: "Neujahr", en: "New Year's Day", zh: "元旦" },
  jurisdictions: "all",
  scope: "statewide",
  regions: [],
  date: { kind: "fixed", month: 1, day: 1 },
};
const acceptedRulesSha = sha256(stableStringify([rule]));
const kmkAccepted = composite("th-ics", sha256("ics v1"), "annual-pdf", sha256("pdf v1"));

describe("source monitor", () => {
  it("reports a single-document source as unchanged, then as changed", async () => {
    const source = pdfSource("kmk-pdf-de-th");
    const root = await makeWorkspace([source], { [source.id]: single("pdf v1") });

    stubSite({ [pdfUrl]: "pdf v1" });
    expect(await monitorOne(root)).toEqual({
      sourceId: source.id,
      reachable: true,
      fingerprint: sha256("pdf v1"),
      changed: false,
      reviewBy: "2027-01-31",
    });

    stubSite({ [pdfUrl]: "pdf v2" });
    expect(await monitorOne(root)).toMatchObject({
      changed: true,
      changedDocuments: ["annual-pdf"],
    });
  });

  it.each([
    { name: "nothing changed", ics: "ics v1", pdf: "pdf v1", changedDocuments: undefined },
    { name: "only the main document", ics: "ics v2", pdf: "pdf v1", changedDocuments: ["th-ics"] },
    {
      name: "only the cross-check PDF",
      ics: "ics v1",
      pdf: "pdf v2",
      changedDocuments: ["annual-pdf"],
    },
    {
      name: "both documents",
      ics: "ics v2",
      pdf: "pdf v2",
      changedDocuments: ["th-ics", "annual-pdf"],
    },
  ])("compares both KMK documents: $name", async ({ ics, pdf, changedDocuments }) => {
    const root = await makeWorkspace([icsSource()], { "kmk-ics-de-th": kmkAccepted });
    stubSite({ [icsUrl]: ics, [pdfUrl]: pdf });

    const result = await monitorOne(root);

    expect(result.reachable).toBe(true);
    expect(result.changed).toBe(changedDocuments !== undefined);
    expect(result.changedDocuments).toEqual(changedDocuments);
    expect(result.fingerprint).toBe(sha256(`${sha256(ics)}:${sha256(pdf)}`));
  });

  it("reports an unreachable cross-check PDF instead of calling the source unchanged", async () => {
    const root = await makeWorkspace([icsSource()], { "kmk-ics-de-th": kmkAccepted });
    stubSite({ [icsUrl]: "ics v1" });

    const result = await monitorOne(root);

    expect(result.reachable).toBe(false);
    expect(result.error).toBe("annual-pdf: Source returned HTTP 503 Service Unavailable");
    expect(result.changed).toBeUndefined();
    expect(result.changedDocuments).toBeUndefined();
    expect(result.fingerprint).toBeUndefined();
  });

  it("still reports a known change when another document is unreachable", async () => {
    const root = await makeWorkspace([icsSource()], { "kmk-ics-de-th": kmkAccepted });
    stubSite({ [pdfUrl]: "pdf v2" });

    expect(await monitorOne(root)).toMatchObject({
      reachable: false,
      changed: true,
      changedDocuments: ["annual-pdf"],
      error: "th-ics: Source returned HTTP 503 Service Unavailable",
    });
  });

  it.each([
    { name: "nothing changed", law: "law v1", rulesSha: acceptedRulesSha, changed: undefined },
    { name: "only the law page", law: "law v2", rulesSha: acceptedRulesSha, changed: ["th-law"] },
    {
      name: "only the local rules",
      law: "law v1",
      rulesSha: sha256("rules reviewed earlier"),
      changed: ["public-holiday-rules"],
    },
  ])("compares the law page and the local rules: $name", async ({ law, rulesSha, changed }) => {
    const root = await makeWorkspace([lawSource()], {
      "public-law-de-th": composite("th-law", sha256("law v1"), "public-holiday-rules", rulesSha),
    });
    stubSite({ [lawUrl]: law });

    const result = await monitorOne(root);

    expect(result.changed).toBe(changed !== undefined);
    expect(result.changedDocuments).toEqual(changed);
  });

  it("reports a source without an accepted batch as changed", async () => {
    const root = await makeWorkspace([icsSource()], {});
    stubSite({ [icsUrl]: "ics v1", [pdfUrl]: "pdf v1" });

    expect(await monitorOne(root)).toMatchObject({ reachable: true, changed: true });
  });

  it("requests a document shared by several sources once", async () => {
    const root = await makeWorkspace(
      [pdfSource("kmk-pdf-a"), pdfSource("kmk-pdf-b"), icsSource()],
      {},
    );
    const requested = stubSite({ [icsUrl]: "ics v1", [pdfUrl]: "pdf v1" });

    const report = await monitorSources(root);

    expect(report.sources.map((source) => source.reachable)).toEqual([true, true, true]);
    expect(requested.sort()).toEqual([pdfUrl, icsUrl]);
  });

  it("does not call a law page unchanged when only the local rules could be checked", async () => {
    const root = await makeWorkspace([lawSource()], {
      "public-law-de-th": composite(
        "th-law",
        sha256("law v1"),
        "public-holiday-rules",
        acceptedRulesSha,
      ),
    });
    stubSite({});

    const result = await monitorOne(root);

    expect(result.reachable).toBe(false);
    expect(result.changed).toBeUndefined();
  });

  it("names every document that could not be reached", async () => {
    const root = await makeWorkspace([icsSource()], { "kmk-ics-de-th": kmkAccepted });
    stubSite({});

    const { error } = await monitorOne(root);

    expect(error).toContain("th-ics: ");
    expect(error).toContain("annual-pdf: ");
  });

  it("agrees with the fingerprint a refresh records", async () => {
    const root = await makeWorkspace([lawSource()], {});
    stubSite({ [lawUrl]: "law v1" });

    const run = await refreshSources({ workspaceRoot: root });

    const recorded = run.sources[0]?.fingerprint;
    expect(recorded?.sha256).toBe(sha256(`${sha256("law v1")}:${acceptedRulesSha}`));
    expect(recorded?.documents?.map((document) => document.documentId)).toEqual([
      "th-law",
      "public-holiday-rules",
    ]);
    expect((await monitorOne(root)).fingerprint).toBe(recorded?.sha256);
  });

  it.each([
    {
      name: "with a message",
      cause: new Error("Connect Timeout Error"),
      reason: "Connect Timeout Error",
    },
    {
      name: "with only a code",
      cause: Object.assign(new AggregateError([]), { code: "ECONNREFUSED" }),
      reason: "ECONNREFUSED",
    },
  ])("explains why a connection failed: cause $name", async ({ cause, reason }) => {
    const root = await makeWorkspace([pdfSource("kmk-pdf-de-th")], {});
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed", { cause });
    });

    expect((await monitorOne(root)).error).toBe(`annual-pdf: fetch failed: ${reason}`);
  });
});

async function monitorOne(root: string) {
  const [result] = (await monitorSources(root)).sources;
  if (!result) {
    throw new Error("The monitor reported no source.");
  }
  return result;
}

/** Serves the given bodies by URL and HTTP 503 for every other URL. Returns the requested URLs. */
function stubSite(bodies: Record<string, string>): string[] {
  const requested: string[] = [];
  vi.stubGlobal("fetch", async (url: URL) => {
    requested.push(url.href);
    const body = bodies[url.href];
    return body === undefined
      ? new Response("", { status: 503, statusText: "Service Unavailable" })
      : new Response(body, { headers: { "content-type": "text/plain" } });
  });
  return requested;
}

function pdfSource(id: string): SourceManifest {
  return makeSource(id, "kmk-pdf", makeDocument("annual-pdf", pdfUrl, "pdf"));
}

function icsSource(): SourceManifest {
  return {
    ...makeSource("kmk-ics-de-th", "kmk-ics", makeDocument("th-ics", icsUrl, "ics")),
    crossCheckDocumentId: "annual-pdf",
    crossCheckDocument: makeDocument("annual-pdf", pdfUrl, "pdf"),
  };
}

function lawSource(): SourceManifest {
  return {
    ...makeSource("public-law-de-th", "public-rules", makeDocument("th-law", lawUrl, "html")),
    category: "public",
    period: {
      kind: "calendarYear",
      id: "2026",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    },
  };
}

function makeDocument(
  id: string,
  fetchUrl: string,
  format: SourceDocument["format"],
): SourceDocument {
  return {
    schemaVersion: 1,
    id,
    name: id,
    homepageUrl: "https://official.example/",
    fetchUrl,
    format,
    license: { note: "Test", redistribution: "unknown" },
    fetch: {
      expectedContentTypes: ["text/plain"],
      allowedHosts: ["official.example"],
      timeoutMs: 1_000,
      maxBytes: 10_000,
      maxRedirects: 0,
    },
    freshness: { retrievalCadenceDays: 90, reviewBy: "2027-01-31" },
  };
}

function makeSource(
  id: string,
  adapter: SourceManifest["adapter"],
  document: SourceDocument,
): SourceManifest {
  return {
    ...document,
    id,
    documentId: document.id,
    authority: "official",
    category: "school",
    jurisdiction: "DE-TH",
    adapter,
    enabled: true,
    period: {
      kind: "schoolYear",
      id: "2026-27",
      startDate: "2026-08-01",
      endDate: "2027-07-31",
    },
  };
}

function single(body: string): SourceFingerprint {
  return {
    sha256: sha256(body),
    bytes: body.length,
    contentType: "text/plain",
    retrievedAt: "2026-07-01T00:00:00.000Z",
    finalUrl: "https://official.example/accepted",
  };
}

function composite(
  mainId: string,
  mainSha: string,
  secondaryId: string,
  secondarySha: string,
): SourceFingerprint {
  const { sha256: _, retrievedAt, ...document } = single("accepted");
  return {
    ...document,
    retrievedAt,
    sha256: sha256(`${mainSha}:${secondarySha}`),
    documents: [
      { ...document, documentId: mainId, sha256: mainSha },
      { ...document, documentId: secondaryId, sha256: secondarySha },
    ],
  };
}

async function makeWorkspace(
  sources: SourceManifest[],
  accepted: Record<string, SourceFingerprint>,
): Promise<string> {
  const root = await mkdtemp(resolve(tmpdir(), "hsg-monitor-"));
  temporaryRoots.push(root);
  await mkdir(resolve(root, "data/sources"), { recursive: true });
  // JSON is valid YAML, so manifests and rules can be written as JSON.
  await writeFile(
    resolve(root, "data/public-holiday-rules.yaml"),
    JSON.stringify({ schemaVersion: 1, rules: [rule] }),
  );
  for (const source of sources) {
    await writeFile(resolve(root, `data/sources/${source.id}.yaml`), JSON.stringify(source));
    const fingerprint = accepted[source.id];
    if (fingerprint) {
      await writeJsonAtomic(resolve(root, `data/accepted/batches/${source.id}.json`), {
        schemaVersion: 1,
        source,
        fingerprint,
        records: [],
        review: {
          schemaVersion: 1,
          runId: "run-accepted",
          sourceId: source.id,
          jurisdiction: source.jurisdiction,
          periodId: source.period.id,
          decision: "approved",
          reviewer: "Reviewer",
          reviewedAt: "2026-07-01T00:00:00.000Z",
          notes: "",
          fingerprintSha256: fingerprint.sha256,
          overrideIds: [],
          resolutionIds: [],
        },
      } satisfies AcceptedBatch);
    }
  }
  return root;
}
