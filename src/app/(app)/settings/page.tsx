import { requireAuth, hasRole } from "@/server/auth/session";
import { db } from "@/server/db";
import { changePasswordAction, createApiTokenAction, createUserAction, deleteDemoDataAction, removeUserAction, resetUserMfaAction, revokeApiTokenAction, setUserRoleAction, updateOrgAction } from "@/server/actions/settings";
import { agentEffort, agentModel, agentMonthlyBudgetUsd, isAgentConfigured } from "@/server/agent/config";
import { monthSpendUsd } from "@/server/agent/engine";
import { toolCatalog } from "@/server/agent/tools/registry";
import { fmtDate } from "@/lib/format";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Field, Input, Notice, PageHeader, Select, TBody, TD, TH, THead, TR, Table } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { TouchIdSetup } from "@/components/touch-id";
import { revokeDeviceKeyAction } from "@/server/actions/device-keys";
import { PasskeySetup } from "@/components/passkey";
import { revokePasskeyAction } from "@/server/actions/passkeys";
import { onPasskeyHost } from "@/server/auth/passkey";
import { PushSetup } from "@/components/push-setup";
import { removePushAction, setPushLevelAction, testPushAction } from "@/server/actions/push";
import { pushPublicKey } from "@/server/notify/push";

const ROLES = ["OWNER", "ADMIN", "ACCOUNTANT", "OPERATIONS", "VIEWER"] as const;
const ROLE_HELP: Record<string, string> = { OWNER: "tutto, inclusi altri owner", ADMIN: "integrazioni, utenti, impostazioni", ACCOUNTANT: "riconciliazione, pagamenti fatture, import", OPERATIONS: "sync, upload XML, import CSV, spedizioni", VIEWER: "sola lettura ed export" };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string; token?: string; pushNotice?: string; pushError?: string }> }) {
  const auth = await requireAuth();
  const sp = await searchParams;
  const isAdmin = hasRole(auth.role, "ADMIN");
  const [org, members, audit, demoCount, sessions] = await Promise.all([
    db.organization.findUniqueOrThrow({ where: { id: auth.organizationId } }),
    db.membership.findMany({ where: { organizationId: auth.organizationId }, include: { user: { select: { id: true, name: true, email: true, mfaEnabledAt: true, lastLoginAt: true, lockedUntil: true } } }, orderBy: { createdAt: "asc" } }),
    isAdmin ? db.auditLog.findMany({ where: { organizationId: auth.organizationId }, orderBy: { createdAt: "desc" }, take: 60, include: { user: { select: { name: true } } } }) : Promise.resolve([]),
    db.order.count({ where: { organizationId: auth.organizationId, isDemo: true } }),
    db.session.count({ where: { organizationId: auth.organizationId, revokedAt: null, expiresAt: { gt: new Date() } } }),
  ]);
  const deviceKeys = await db.deviceKey.findMany({ where: { userId: auth.userId, organizationId: auth.organizationId, revokedAt: null }, orderBy: { createdAt: "asc" } });
  const passkeys = await db.passkey.findMany({ where: { userId: auth.userId, organizationId: auth.organizationId, revokedAt: null }, orderBy: { createdAt: "asc" } });
  const viaPasskeyHost = await onPasskeyHost();
  const pushDevices = await db.pushSubscription.findMany({ where: { userId: auth.userId, organizationId: auth.organizationId }, orderBy: { createdAt: "asc" } });
  const [spent, runs, tokens] = await Promise.all([
    monthSpendUsd(auth.organizationId),
    db.agentRun.groupBy({ by: ["kind"], where: { organizationId: auth.organizationId, startedAt: { gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1) } }, _count: { _all: true }, _sum: { costUsd: true, inputTokens: true, outputTokens: true } }),
    isAdmin ? db.apiToken.findMany({ where: { organizationId: auth.organizationId }, orderBy: { createdAt: "desc" }, include: { organization: { select: { id: true } } } }) : Promise.resolve([]),
  ]);
  const mcpUrl = `${process.env.APP_URL ?? "http://localhost:3000"}/api/mcp`;
  return (
    <div>
      <PageHeader title="Impostazioni" subtitle={`Organizzazione, utenti e sicurezza. Sessioni attive: ${sessions}.`} />
      {sp.notice ? <div className="mb-4"><Notice tone="ok">{sp.notice}</Notice></div> : null}
      {sp.error ? <div className="mb-4"><Notice tone="bad">{sp.error}</Notice></div> : null}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Organizzazione</CardTitle><CardDescription>La P.IVA classifica le fatture (emesse/ricevute) e filtra gli account Aruba multi-azienda. Il fuso orario definisce i confini giornalieri di tutti i report.</CardDescription></CardHeader>
          <CardContent>
            <form action={updateOrgAction} className="grid gap-3 sm:grid-cols-2">
              <Field label="Nome" className="sm:col-span-2"><Input name="name" defaultValue={org.name} disabled={!isAdmin} required /></Field>
              <Field label="Partita IVA"><Input name="vatNumber" defaultValue={org.vatNumber ?? ""} placeholder="01234567890" disabled={!isAdmin} /></Field>
              <Field label="Codice fiscale"><Input name="fiscalCode" defaultValue={org.fiscalCode ?? ""} disabled={!isAdmin} /></Field>
              <Field label="Fuso orario"><Input name="timezone" defaultValue={org.timezone} disabled={!isAdmin} /></Field>
              <Field label="Valuta base"><Input name="baseCurrency" defaultValue={org.baseCurrency} maxLength={3} disabled={!isAdmin} /></Field>
              {isAdmin ? <div className="sm:col-span-2"><Button type="submit">Salva</Button></div> : null}
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>La tua sicurezza</CardTitle><CardDescription>{auth.email} · ruolo {auth.role}. MFA obbligatoria per tutti.</CardDescription></CardHeader>
          <CardContent>
            <form action={changePasswordAction} className="grid gap-3 sm:grid-cols-2">
              <Field label="Password attuale"><Input name="current" type="password" autoComplete="current-password" required /></Field>
              <Field label="Nuova password" help="≥ 12 caratteri, maiuscole, minuscole, numeri"><Input name="next" type="password" autoComplete="new-password" minLength={12} required /></Field>
              <div className="sm:col-span-2"><Button type="submit" variant="outline">Cambia password</Button></div>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Accesso con Touch ID</CardTitle><CardDescription>Nell&apos;app MOAI OS sul Mac entri con il dito, senza password né codice. La chiave resta nel chip di sicurezza del Mac e non si può copiare: se perdi il Mac, disattivalo da qui.</CardDescription></CardHeader>
          <CardContent className="flex flex-col gap-4">
            <TouchIdSetup activeFingerprints={deviceKeys.map((k) => k.fingerprint)} />
            {deviceKeys.length ? (
              <Table>
                <THead><TR><TH>Mac</TH><TH>Attivato</TH><TH>Ultimo accesso</TH><TH></TH></TR></THead>
                <TBody>
                  {deviceKeys.map((k) => (
                    <TR key={k.id}>
                      <TD>{k.name}</TD>
                      <TD>{fmtDate(k.createdAt, auth.timezone)}</TD>
                      <TD>{k.lastUsedAt ? fmtDate(k.lastUsedAt, auth.timezone) : "—"}</TD>
                      <TD><form action={revokeDeviceKeyAction}><input type="hidden" name="id" value={k.id} /><Button size="sm" variant="ghost" className="text-bad">Disattiva</Button></form></TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Accesso con Face ID</CardTitle><CardDescription>Sull&apos;iPhone entri con Face ID, senza password né codice. La chiave resta nel Portachiavi del telefono e non arriva mai a MOAI OS: se perdi il telefono, disattivalo da qui.</CardDescription></CardHeader>
          <CardContent className="flex flex-col gap-4">
            <PasskeySetup onPasskeyHost={viaPasskeyHost} />
            {passkeys.length ? (
              <Table>
                <THead><TR><TH>Dispositivo</TH><TH>Attivato</TH><TH>Ultimo accesso</TH><TH></TH></TR></THead>
                <TBody>
                  {passkeys.map((k) => (
                    <TR key={k.id}>
                      <TD>{k.name}</TD>
                      <TD>{fmtDate(k.createdAt, auth.timezone)}</TD>
                      <TD>{k.lastUsedAt ? fmtDate(k.lastUsedAt, auth.timezone) : "—"}</TD>
                      <TD><form action={revokePasskeyAction}><input type="hidden" name="id" value={k.id} /><Button size="sm" variant="ghost" className="text-bad">Disattiva</Button></form></TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            ) : null}
          </CardContent>
        </Card>

        <Card id="notifiche" className="scroll-mt-24">
          <CardHeader><CardTitle>Notifiche sul telefono</CardTitle><CardDescription>Quando il monitor trova un avviso nuovo (o uno diventa più grave) ti arriva una notifica, come da un&apos;app. Tocchi la notifica e si apre la pagina giusta. Serve il Mac acceso.</CardDescription></CardHeader>
          <CardContent className="flex flex-col gap-4">
            {sp.pushNotice ? <Notice tone="ok">{sp.pushNotice}</Notice> : null}
            {sp.pushError ? <Notice tone="bad">{sp.pushError}</Notice> : null}
            <PushSetup publicKey={pushPublicKey()} subscribedEndpoints={pushDevices.map((d) => d.endpoint)} />
            {pushDevices.length ? (
              <div className="flex flex-col divide-y divide-smoke/70 rounded-xl border border-smoke/80">
                {pushDevices.map((d) => (
                  <div key={d.id} className="flex flex-col gap-2 p-3">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-sm font-medium">{d.name}</span>
                      <span className="text-[11px] text-graphite">{d.lastSuccessAt ? `ultima notifica ${fmtDate(d.lastSuccessAt, auth.timezone, true)}` : `attivato ${fmtDate(d.createdAt, auth.timezone)}`}</span>
                    </div>
                    {d.lastError ? <p className="text-xs text-bad">Ultimo invio non riuscito: {d.lastError}</p> : null}
                    <div className="flex flex-wrap items-center gap-2">
                      <form action={setPushLevelAction} className="flex items-center gap-1">
                        <input type="hidden" name="id" value={d.id} />
                        <Select name="level" defaultValue={d.minSeverity === "CRITICAL" ? "CRITICAL" : "WARNING"} className="h-8 w-auto text-xs">
                          <option value="WARNING">Critici e da guardare</option>
                          <option value="CRITICAL">Solo critici</option>
                        </Select>
                        <Button size="sm" variant="outline">Salva</Button>
                      </form>
                      <form action={testPushAction}><input type="hidden" name="id" value={d.id} /><Button size="sm" variant="outline">Invia una prova</Button></form>
                      <form action={removePushAction}><input type="hidden" name="id" value={d.id} /><Button size="sm" variant="ghost" className="text-bad">Disattiva</Button></form>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Utenti</CardTitle><CardDescription>Least privilege: assegna il ruolo minimo necessario. {Object.entries(ROLE_HELP).map(([r, h]) => `${r}: ${h}`).join(" · ")}</CardDescription></CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Table>
              <THead><TR><TH>Nome</TH><TH>Email</TH><TH>Ruolo</TH><TH>MFA</TH><TH>Ultimo accesso</TH>{isAdmin ? <TH></TH> : null}</TR></THead>
              <TBody>
                {members.map((m) => (
                  <TR key={m.id}>
                    <TD className="font-medium">{m.user.name}{m.user.id === auth.userId ? <span className="ml-1 text-xs text-graphite">(tu)</span> : null}</TD><TD className="text-xs">{m.user.email}</TD>
                    <TD>{isAdmin && m.user.id !== auth.userId ? <form action={setUserRoleAction} className="flex gap-1"><input type="hidden" name="userId" value={m.user.id} /><Select name="role" defaultValue={m.role} className="h-7 w-36 text-xs">{ROLES.map((r) => <option key={r} value={r}>{r}</option>)}</Select><Button size="sm" variant="outline">OK</Button></form> : <Badge tone="dark">{m.role}</Badge>}</TD>
                    <TD>{m.user.mfaEnabledAt ? <Badge tone="ok">attiva</Badge> : <Badge tone="warn">da attivare</Badge>}{m.user.lockedUntil && m.user.lockedUntil > new Date() ? <Badge tone="bad" className="ml-1">bloccato</Badge> : null}</TD>
                    <TD className="text-xs">{fmtDate(m.user.lastLoginAt, auth.timezone, true)}</TD>
                    {isAdmin ? <TD>{m.user.id !== auth.userId ? <div className="flex gap-1"><form action={resetUserMfaAction}><input type="hidden" name="userId" value={m.user.id} /><Button size="sm" variant="ghost">Reset MFA</Button></form><form action={removeUserAction}><input type="hidden" name="userId" value={m.user.id} /><Button size="sm" variant="ghost" className="text-bad">Revoca</Button></form></div> : null}</TD> : null}
                  </TR>
                ))}
              </TBody>
            </Table>
            {isAdmin ? (
              <details className="rounded-lg border border-smoke p-3">
                <summary className="cursor-pointer text-sm font-medium">Aggiungi utente</summary>
                <form action={createUserAction} className="mt-3 grid gap-3 sm:grid-cols-4">
                  <Field label="Nome"><Input name="name" required /></Field>
                  <Field label="Email"><Input name="email" type="email" required /></Field>
                  <Field label="Ruolo"><Select name="role" defaultValue="VIEWER">{ROLES.filter((r) => r !== "OWNER" || auth.role === "OWNER").map((r) => <option key={r} value={r}>{r}</option>)}</Select></Field>
                  <Field label="Password iniziale" help="da comunicare su canale sicuro"><Input name="password" type="text" autoComplete="off" minLength={12} required /></Field>
                  <div className="sm:col-span-4"><Button type="submit" size="sm">Crea</Button></div>
                </form>
              </details>
            ) : null}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Assistente</CardTitle><CardDescription>Modello {agentModel()} · effort {agentEffort()} · budget mensile {agentMonthlyBudgetUsd()} USD (AGENT_MODEL, AGENT_EFFORT, AGENT_MONTHLY_BUDGET_USD nel file .env). La chiave API resta solo sul server.</CardDescription></CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-[minmax(0,1fr)_1fr]">
            <div className="text-sm">
              <p className="flex items-center gap-2">Stato: {isAgentConfigured() ? <Badge tone="ok">configurato</Badge> : <Badge tone="warn">ANTHROPIC_API_KEY mancante</Badge>}</p>
              <p className="mt-2">Speso questo mese: <strong className="tabular">{spent.toFixed(2)} USD</strong> su {agentMonthlyBudgetUsd()}.</p>
              <ul className="mt-2 text-xs text-graphite">{runs.map((r) => <li key={r.kind}>{r.kind}: {r._count._all} esecuzioni · {Number(r._sum.costUsd ?? 0).toFixed(3)} USD · {r._sum.inputTokens ?? 0} token in / {r._sum.outputTokens ?? 0} out</li>)}{runs.length === 0 ? <li>Nessuna esecuzione questo mese.</li> : null}</ul>
              {!isAgentConfigured() ? <p className="mt-3 rounded-lg border border-warn/30 bg-warn-bg p-2 text-xs text-warn">Per attivarlo: crea una chiave su console.anthropic.com, aggiungi <code>ANTHROPIC_API_KEY=…</code> al file <code>.env</code> nella cartella moai-os e riavvia <code>npm run dev</code>.</p> : null}
            </div>
            <details className="text-xs">
              <summary className="cursor-pointer text-sm">Strumenti dell'assistente ({toolCatalog().length})</summary>
              <ul className="mt-2 max-h-72 overflow-y-auto">{toolCatalog().map((t) => <li key={t.name} className="flex items-start gap-2 border-b border-smoke/60 py-1"><Badge tone={t.risk === "read" ? "muted" : t.risk === "write" ? "ok" : "warn"}>{t.risk === "read" ? "legge" : t.risk === "write" ? "scrive" : "approvazione"}</Badge><span className="font-mono">{t.name}</span><span className="text-graphite">≥ {t.minRole}</span></li>)}</ul>
            </details>
          </CardContent>
        </Card>

        {isAdmin ? (
          <Card className="lg:col-span-2">
            <CardHeader><CardTitle>Accesso MCP (Claude Desktop, Claude Code)</CardTitle><CardDescription>Espone gli strumenti di sola lettura di MOAI OS ad altri agenti via Model Context Protocol. Endpoint: <code>{mcpUrl}</code>. I token sono mostrati una sola volta e salvati solo come hash; nessuna scrittura è possibile via MCP.</CardDescription></CardHeader>
            <CardContent className="flex flex-col gap-4">
              {sp.token ? <Notice tone="ok"><p className="text-xs">Token (copialo ora, non verrà più mostrato):</p><code className="block break-all text-xs">{sp.token}</code><p className="mt-2 text-xs">Claude Code: <code>claude mcp add --transport http moai-os {mcpUrl} --header &quot;Authorization: Bearer {sp.token}&quot;</code></p></Notice> : null}
              {tokens.length ? (
                <Table>
                  <THead><TR><TH>Nome</TH><TH>Creato</TH><TH>Ultimo uso</TH><TH>Scade</TH><TH>Stato</TH><TH></TH></TR></THead>
                  <TBody>{tokens.map((t) => <TR key={t.id}><TD className="font-medium">{t.name}</TD><TD className="text-xs">{fmtDate(t.createdAt, auth.timezone, true)}</TD><TD className="text-xs">{t.lastUsedAt ? fmtDate(t.lastUsedAt, auth.timezone, true) : "mai"}</TD><TD className="text-xs">{fmtDate(t.expiresAt, auth.timezone)}</TD><TD>{t.revokedAt ? <Badge tone="muted">revocato</Badge> : t.expiresAt && t.expiresAt < new Date() ? <Badge tone="muted">scaduto</Badge> : <Badge tone="ok">attivo</Badge>}</TD><TD>{!t.revokedAt ? <form action={revokeApiTokenAction}><input type="hidden" name="id" value={t.id} /><Button size="sm" variant="ghost" className="text-bad">Revoca</Button></form> : null}</TD></TR>)}</TBody>
                </Table>
              ) : <p className="text-sm text-graphite">Nessun token.</p>}
              <form action={createApiTokenAction} className="flex flex-wrap items-end gap-2">
                <Field label="Nome"><Input name="name" placeholder="Claude Desktop di Giulio" className="w-56" /></Field>
                <Field label="Durata (giorni)"><Input name="days" type="number" min={1} max={365} defaultValue={90} className="w-28" /></Field>
                <Button type="submit" size="sm">Crea token</Button>
              </form>
            </CardContent>
          </Card>
        ) : null}

        {isAdmin ? (
          <Card className="lg:col-span-2">
            <CardHeader><CardTitle>Dati demo</CardTitle><CardDescription>{demoCount ? `${demoCount} ordini demo presenti (etichettati DEMO in ogni tabella).` : "Nessun dato demo. Per crearne: npm run db:seed-demo (solo ambiente demo)."} DEMO_MODE={process.env.DEMO_MODE ?? "false"}.</CardDescription></CardHeader>
            {demoCount ? <CardContent><form action={deleteDemoDataAction}><Button type="submit" variant="destructive" size="sm">Elimina tutti i dati demo</Button></form></CardContent> : null}
          </Card>
        ) : null}

        {isAdmin ? (
          <Card className="lg:col-span-2">
            <CardHeader><CardTitle>Audit log</CardTitle><CardDescription>Ultime 60 azioni. Accessi, modifiche integrazioni, decisioni di riconciliazione, modifiche manuali, export.</CardDescription></CardHeader>
            <CardContent>
              <Table>
                <THead><TR><TH>Quando</TH><TH>Chi</TH><TH>Azione</TH><TH>Entità</TH><TH>Dettagli</TH></TR></THead>
                <TBody>
                  {audit.map((a) => (
                    <TR key={a.id}><TD className="whitespace-nowrap text-xs">{fmtDate(a.createdAt, auth.timezone, true)}</TD><TD className="text-xs">{a.user?.name ?? "sistema"}</TD><TD className="font-mono text-xs">{a.action}</TD><TD className="text-xs">{a.entityType ? `${a.entityType} ${a.entityId?.slice(0, 10) ?? ""}` : ""}</TD><TD className="max-w-md truncate font-mono text-[11px] text-graphite" title={JSON.stringify(a.metadata)}>{JSON.stringify(a.metadata).slice(0, 140)}</TD></TR>
                  ))}
                </TBody>
              </Table>
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
