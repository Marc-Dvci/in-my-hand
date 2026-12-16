# Built with the AWS Agent Toolkit

In My Hand was built and is deployed with the `aws-amplify` skill of the AWS Agent Toolkit, on Amplify Gen 3.

## December 16 release

![Redacted CLI summary of the installed aws-amplify skill, the references consulted and the applied migrations in preview and production](screens/release-evidence.png)

This is a rendered [CLI summary](release-evidence.txt). [Its generator](../scripts/release-evidence.mjs) reads the installed skill version and reference titles, then queries each environment's migration state. It records only the project name, status, migration names and deployment identifiers.

This release added the letter finder and cards written from old letters. The Gen 3 instructions on applied migrations, grants and row level security guided its three migrations.

1. The [first migration](../migrations/20261216100000_letters_keep_their_place_in_old_words.sql) records where each letter of an old word comes from (`origin` on traces and saved letters), and acceptance copies it into the hand.
2. The [second migration](../migrations/20261216150000_cards_keep_the_width_of_the_ink.sql) keeps the width of the ink at every point and checks it on approval (`private.same_pen`), next to the shape check.
3. The [third migration](../migrations/20261216180000_old_ink_keeps_its_width.sql) refuses a card that draws ink from an old letter without its widths.

Preview deployments `k137lk19p4`, `7ldu7vzj9e` and `z4hongmktu` and production deployments `e0kkgt7rqj` and `gke6g2vtwf` applied them. Both environments report nine migrations applied and none pending. After the last deployment, the preview passed 39 Data API tests, and preview and production each passed 12 Chromium tests, with live Amazon Bedrock readings and axe checks.

## December 15 release

Deployment `dloht6gol9` applied the [sharing migration](../migrations/20261214212000_card_sources_and_sharing.sql) (carer access, an approval transaction, a dedicated check code, ink totals computed at approval) and an [index on the trace table](../migrations/20261215111000_trace_page_index.sql) that Amplify database lint asked for. The catalog and security checks returned zero findings.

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
