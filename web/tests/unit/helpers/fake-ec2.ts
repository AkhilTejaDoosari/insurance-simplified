// TESTS ONLY: a local HTTP server that answers like EC2 for the engine's one server, so the real AWS
// SDK runs against it. It knows the two calls the web app's role may make and refuses anything else.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { EC2Client } from "@aws-sdk/client-ec2";
import { EC2_CLIENT_OPTIONS, Ec2ServerControl, type EngineServer } from "@/app/lib/engine/wake";

export const SECRET_ID = "i-0123456789abcdef0";

export class FakeEc2 {
  servers: (EngineServer & { name?: string })[] = [];
  /** Every call: its action and, for a start, the id. */
  readonly log: string[] = [];
  /** An AWS error code per action, e.g. StartInstances: "UnauthorizedOperation". */
  refuse: Record<string, string> = {};
  now: () => number = Date.now;
  /** Runs after a start was accepted. */
  onStart: (server: EngineServer) => void = () => {};
  private server!: Server;
  private url = "";

  static async begin(): Promise<FakeEc2> {
    const fake = new FakeEc2();
    fake.server = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      const [status, xml] = fake.answer(new URLSearchParams(body));
      res.writeHead(status, { "content-type": "text/xml" }).end(`<?xml version="1.0" encoding="UTF-8"?>${xml}`);
    });
    await new Promise<void>((done) => fake.server.listen(0, "127.0.0.1", done));
    fake.url = `http://127.0.0.1:${(fake.server.address() as AddressInfo).port}`;
    return fake;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((done) => this.server.close(() => done()));
  }

  control(): Ec2ServerControl {
    const client = new EC2Client({
      ...EC2_CLIENT_OPTIONS,
      maxAttempts: 1,
      region: "us-east-2",
      endpoint: this.url,
      credentials: { accessKeyId: "test-access-id", secretAccessKey: "test-access-secret", sessionToken: "test-session-token" },
    });
    return new Ec2ServerControl({ roleArn: "arn:aws:iam::111122223333:role/insurance-app-web", client });
  }

  set(phase: EngineServer["phase"], minutesUp: number): void {
    this.servers = [{ id: SECRET_ID, phase, launchedAt: this.now() - minutesUp * 60_000 }];
  }

  get starts(): number {
    return this.log.filter((l) => l.startsWith("StartInstances")).length;
  }

  private answer(q: URLSearchParams): [number, string] {
    const action = q.get("Action") ?? "";
    this.log.push(action === "StartInstances" ? `${action} ${q.get("InstanceId.1")}` : action);
    const no = (code: string): [number, string] => [
      code === "InsufficientInstanceCapacity" ? 500 : 403,
      `<Response><Errors><Error><Code>${code}</Code><Message>zz-leak ${SECRET_ID} arn:aws:iam::111122223333</Message></Error></Errors><RequestID>r</RequestID></Response>`,
    ];
    if (this.refuse[action]) return no(this.refuse[action]);
    const ns = 'xmlns="http://ec2.amazonaws.com/doc/2016-11-15/"';
    if (action === "DescribeInstances") {
      const filters: Record<string, string[]> = {};
      for (let i = 1; q.get(`Filter.${i}.Name`); i++) {
        filters[q.get(`Filter.${i}.Name`)!] = [...q].filter(([k]) => k.startsWith(`Filter.${i}.Value.`)).map(([, v]) => v);
      }
      const shown = this.servers.filter(
        (s) => filters["tag:Name"]?.includes(s.name ?? "insurance-app-engine") && filters["instance-state-name"]?.includes(s.phase),
      );
      const items = shown.map(
        (s) =>
          `<item><instancesSet><item><instanceId>${s.id}</instanceId><instanceState><code>0</code><name>${s.phase}</name></instanceState><launchTime>${new Date(s.launchedAt).toISOString()}</launchTime></item></instancesSet></item>`,
      );
      return [200, `<DescribeInstancesResponse ${ns}><requestId>r</requestId><reservationSet>${items.join("")}</reservationSet></DescribeInstancesResponse>`];
    }
    const server = this.servers.find((s) => s.id === q.get("InstanceId.1"));
    if (action !== "StartInstances" || !server) return no("UnauthorizedOperation");
    if (server.phase === "stopping") return no("IncorrectInstanceState");
    if (server.phase === "stopped") Object.assign(server, { phase: "pending", launchedAt: Math.floor(this.now() / 1000) * 1000 });
    this.onStart(server);
    return [200, `<StartInstancesResponse ${ns}><requestId>r</requestId><instancesSet/></StartInstancesResponse>`];
  }
}
