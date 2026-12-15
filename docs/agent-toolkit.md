# Built with the AWS Agent Toolkit

In My Hand was built and is deployed with the `aws-amplify` skill of the AWS Agent Toolkit, on Amplify Gen 3.

## December 15 release

![Redacted CLI summary of the installed aws-amplify skill, the references consulted and the applied migrations in preview and production](screens/release-evidence.png)

This is a rendered [CLI summary](release-evidence.txt). [Its generator](../scripts/release-evidence.mjs) reads the installed skill version and reference titles, then queries each environment's migration state. It records only the project name, status, migration names and deployment identifiers.

The Gen 3 instructions on applied migrations, grants and row-level security guided two changes.

1. The [sharing migration](../migrations/20261214212000_card_sources_and_sharing.sql) restricts carer access and adds an approval transaction. The database supplies a dedicated check code and computes ink totals at approval. Preview deployment `rsjj9viq5f` applied it.
2. Amplify database lint reported an unindexed foreign key on the trace table. The [following migration](../migrations/20261215111000_trace_page_index.sql) indexes the photo reference. Preview deployment `134444qxy8` applied it. The catalog and security checks returned zero findings. Static procedure analysis was unavailable because this backend lacks the optional `plpgsql_check` extension.

The [deployment script](../scripts/deploy.mjs) builds with the target environment's own publishable backend settings, packages the static site and Node API, and uses the prebuilt workflow. The final preview passed 39 Data API tests and 11 Chromium tests. Deployment `dloht6gol9` applied both changes to production. Both environments reported six migrations applied and zero pending. Production passed its signed-out browser check, API and check-only RPC probes, and database catalog and security checks.

## The skill

```console
$ aws agent-toolkit list-installed-skills --query "skills[].name"
[
    "aws-amplify"
]
```

## What it built and runs

| Part of the app | Where it is in this repository |
|---|---|
| The Amplify Gen 3 project and its two environments, preview and production | [`amplify.jsonc`](../amplify.jsonc) |
| The PostgreSQL schema and every rule of the guard, as migrations the deploy applies | [`migrations/`](../migrations) |
| The site and the Node.js reading route, packaged for Amplify compute | [`scripts/package-amplify.mjs`](../scripts/package-amplify.mjs) |
| Prebuilt deploys (`aws amplifygen3 deploy --prebuilt`), then a check that the backend and the site answer | [`scripts/deploy.mjs`](../scripts/deploy.mjs) |
| The Bedrock API key as an encrypted Amplify secret; the reader models switch with an Amplify variable (`READER_MODEL`, `CHECKER_MODEL`) | [`server/index.ts`](../server/index.ts), [`.env.example`](../.env.example) |
| The sign-in and Data API clients, configured from `aws amplifygen3 backend info` | [`src/lib/backend.ts`](../src/lib/backend.ts) |

## Earlier production deploy

The last lines of `node scripts/deploy.mjs production`, 9 December 2026. That build applied the ink check
([migration](../migrations/20261209115257_the_database_checks_the_ink.sql)) to the production database:

```console
DeploymentID 412upyt5ee created in Environment production!
  Visit:    https://in-my-hand.amplify.app
  -> Queued...
  -> In progress...
  OK Migrations applied in 10s (1 applied, 2 skipped)
  OK Built in 0.8s
  OK Deployed in 6.8s
  OK Deployment succeeded! (20s)
OK Backend READY on branch production: 1 migration applied (20261209115257_the_database_checks_the_ink), 2 already applied; /health answers 200
OK https://in-my-hand.amplify.app answers 200 after 1s
```
