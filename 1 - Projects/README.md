# 1 - Projects

One folder per active project:

    1 - Projects/<name>/
      plan.md            goal and milestone; status: draft → proposed → approved → building → review → done
      steps/NN-slug.md   written by the coordinator, one PR-sized outcome each
      repo/              the code (a git clone), or point `repo:` in plan.md elsewhere

1. Write `plan.md` with Claude (goal, scope, milestone acceptance criteria) and set `status: proposed`.
2. Approve it on the dashboard (Approvals).
3. Run `/build <name>`. The coordinator splits the plan into steps, builders work in parallel on their own branches and PRs, and the verifier tests each PR and then the combined result.
4. Read the milestone evidence and accept it on the dashboard. Move finished projects to `4 - Archives/`.

"Back to draft" and "Request changes" on the dashboard ask what should change; your answer is appended to `plan.md` under `## Review notes`, which the coordinator reads first.

`plan.md` template:

    ---
    type: project
    title: <project name>
    status: draft
    repo: 1 - Projects/<name>/repo
    created: YYYY-MM-DD
    updated: YYYY-MM-DD
    ---
    # <project name>

    ## Goal
    ## Scope and out of scope
    ## Milestone acceptance criteria
    - [ ] `<command>` → <expected observation>
