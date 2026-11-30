# Crew handoffs

Your crew agents (the agents on the **Agents** page) always work in their own thread. When a Space chat or a lead hands work to one of them, VZN starts a thread titled with the agent's name, like `[Thanos] Security audit`, so the work shows in **Activity**, on the handoff board, and in the Space's thread list.

## What you see

Every handoff leaves a receipt in the chat that handed it off: the agent's face, **Handed to Thanos**, and the task. Click it to open the agent's thread. The reply also ends with a line like `Handed to Thanos: Security audit`.

If a reply says an agent is working on something and there is no receipt, the handoff did not happen.

## Crew work never runs hidden

Claude Code can also run agents as in-turn sub-agents, which leave no thread behind. VZN blocks that for crew agents: when Claude tries to run a crew agent that way, VZN stops the call and tells it to hand the work off instead. If handing off is not available in that chat, Claude says so and stops rather than doing the work out of sight.

Ordinary sub-agents (searching the code, exploring a folder) still run inside the turn as before.

## Asking for a handoff

Name the agent and say "hand to": **"Hand the security audit to Thanos"** works better than **"Audit this"**. A bare "audit this" reads as work for the chat you are talking to, which then does it itself.
