import { Button } from "@designiq/ui-kit/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@designiq/ui-kit/components/card";

import { useConfig } from "@/lib/queries";
import { stashReturnTo } from "@/lib/return-to";

export function Login() {
  const cfg = useConfig();
  const providers = cfg.data?.providers ?? [];
  return (
    <div className="mx-auto flex max-w-md flex-col px-6 py-20">
      <Card>
        <CardHeader className="text-center">
          {/* the landing's mark is the official app icon, as the CI prescribes (§8, §11) */}
          <img src="/favicon.svg" alt="" className="mx-auto mb-2 size-12" />
          <CardTitle className="text-2xl">designIQ</CardTitle>
          <CardDescription>
            Collaborative modeling and architecture with AI — live, Git-native, with every model a file in your repo.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {providers.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              This instance has no browser login configured. Point it at your identity provider (
              <code className="bg-muted rounded-sm px-1">LIVE_OIDC_CLIENT_ID</code> next to the OIDC issuer and JWKS
              variables —{" "}
              <a
                className="text-link underline underline-offset-2"
                href="https://github.com/Miragon/design-iq/blob/main/docs/on-prem/configuration.md"
                target="_blank"
                rel="noreferrer"
              >
                configuration guide
              </a>
              ), or run it with <code className="bg-muted rounded-sm px-1">LIVE_AUTH=none</code> for a local evaluation
              without any login.
            </p>
          ) : (
            providers.map((p) => (
              <Button key={p.id} asChild className="w-full">
                {/* the deep-link URL is still in the address bar (Login renders
                    in place of the route) — stash it, the auth callback lands
                    on "/" and the root layout restores it */}
                <a href={`/auth/${p.id}`} onClick={stashReturnTo}>
                  Sign in with {p.label}
                </a>
              </Button>
            ))
          )}
          <p className="text-muted-foreground text-xs">
            Sign-in happens on your identity provider's own pages. You see the repositories you can write to on the git
            host designIQ is connected to. Releases are created under your name, and who merges them stays the
            repository's rule.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
