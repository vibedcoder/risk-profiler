---
"@zagvar/helm-mcp": minor
---

Initial release of the Helm MCP server. It exposes `get_questionnaire`,
`evaluate_risk_profile` and `describe_risk_model` tools and a
`risk_profile_interview` prompt over stdio, with tool schemas generated from
the active definition. Run it with `npx -y @zagvar/helm-mcp`.
