# To do

Things decided on but not built yet. Newest thinking at the top of each section.

## Tabled

- **Report a problem.** A menu item that makes a link holding the exact tower, the
  last 30 or so player actions (including every refusal and its message), the game
  version and the screen size. On a phone it opens the share sheet. No server, no
  account. Tabled on 2026-12-29: not needed yet.

## Waiting for a decision

- **What is a happier resident worth?** (discussed 2026-12-31.) Partly answered 2027-01-01:
  a happy tenant on a fair rent never falls behind, and a happy firm may grow into a second
  office. Still open: whether happiness should also be a goal. Proposal: one of the three
  Stars becomes "Make every neighbour smile for three nights", and the rent buttons show the
  face and the daily cash of each choice.
- **Lower High rent from +25% to about +15%?** (designer review, 2027-01-01.) High rent for
  everyone is still the best plan even with late payers: about $180k a day against $158k.
  Ignoring every trouble costs only 1 to 2%.
- **Bad luck for good shops too?** Only badly placed shops ever shut. A well placed one
  never has a problem.
- **The grocery** wants floors 2 and 3 but arrives around day 20, when they are full.
  Bring it earlier, or drop that wish.
- **Should the bot's game survive a reload?** Today it starts over; only the player's own
  tower is saved.

## Next, in this order (gameplay expert's ranking, 2026-12-29)

1. **Stars.** Three per tower, each a one-line goal; the third opens plot 2. Mini games
   and contracts need this first: without a goal, their rewards count toward nothing.
2. **Elevator Rush**, the first and only mini game for now. Its trigger (long waits) and
   its art (cars, people) already exist. First offered at the first 08:00 rush at least
   one game day after extra cars unlock, while there are long waits: "Morning rush! Help
   run the elevator?" Expires after one game hour. Reward: no long waits until midnight,
   plus star progress.
3. **A second plot**, without skybridges: the big thing to save for.

## Getting around (design agreed, not built)

Worth building while the tower still fits one screen:

- Picking a build card while zoomed in returns to the whole tower if the suggested
  spot is off screen.

For towers of 20 to 40 floors and for several towers:

- A floor rail: the floor numbers become a thin strip showing the whole tower in
  miniature, with a bracket for what is on screen. Drag to scrub, tap to jump. Dots mark
  floors that need attention. The default view becomes fit-to-width with vertical scroll.
- In build mode the camera follows the ghost and scrolls when dragged near an edge.
- The "1/11" chip opens a skyline of plots, each with its own alert dot.

## More photos for the lobby wall

The wall and its first twelve photos (Grand Opening came with the high lobby) are built (`src/sim/album.ts`, `src/ui/photos.ts`).
They are called **Photos** on screen, never "achievements". Next batch:

- Needs small counters only: Welcome Back (a family returns to its old home, rare), Three
  at Once (three move-ins in one hour), Last Minute (stayed on the very last day), Full
  House, All Smiles, Sweet Dreams (seven nights with nobody on notice), Top Dollar (high
  rent for all, nobody leaving), Dream Home (an apartment at 100, rare).
- Needs two new random events: **golden sunset** (about 1 evening in 6) and **famous
  guest** (about 1 day in 5, if a business scores 70+). Photos: Golden Hour, Famous Guest,
  Sunset Dinner (both on one day, rare). One roll a day at a fixed hour, no cash, nothing
  to tap in time, guaranteed by the eighth day without one.
- Needs later features: Rush Hero (Elevator Rush), Early Bird and Same Name (plot 2).

Rules: hidden until earned; each earned once, ever; no cash; no photo may need a restart
until plot 2 exists; no "meet every family", streaks, daily logins, counts or progress
bars; watch mode never earns one. Coming back is what the weekly card is for
(`src/sim/weekly.ts`): five check-offs a week, one a day at most, nothing lost by missing one.

- A finished tower is full, so nobody new moves in and the move-in photos (Night Owls,
  Eleven Eleven) mostly come from the next tower. Plot 2 fixes that without a restart.

## Guests, accounts and fair play (designed 2026-12-31, not built)

Today there is no backend and no user id: the whole game is one save in the browser.
Build this with cloud saves, and before any leaderboard. Assumes Supabase Auth.

**Guest id**

- The server issues it (anonymous sign-in); the browser never makes one up. The id is not
  a secret. What proves who you are is the signed session token that comes with it.
- Ask for it late: at the first cloud save (end of day 1), not on page load. Play never
  waits for it, and works offline without it.
- The browser never writes to tables directly. Every write goes through one server
  function that takes the user from the verified token, never from an id in the request.
- Keep the token out of reach of injected scripts: a strict content security policy, or an
  HttpOnly, Secure, SameSite cookie set by our own server function.

**Signing up and signing in**

- New email or Google/Apple account: link it to the guest. Same user id, nothing moves.
- Account already exists: read the guest's save first, sign in, then ask "Which tower do
  you want to keep playing?" showing both. Never add money or towers together. Keep the
  other save for 30 days. Photos are the union of both.
- Never move data by a guest id sent from the browser: that lets anyone take any guest's
  game. Write only to the signed-in user's own rows.

**Abuse limits**

- Invisible Turnstile check on guest creation, plus a limit per IP (Supabase's default is
  30 an hour; schools and families share an IP, so do not go very low).
- Per-user limits on saves (about one every 30 seconds) and a cap on save size.
- Delete guests who never came back after 30 days, and any guest idle for 180 days.
- A guest is worth nothing by itself: no gifts per account, and leaderboards need a linked
  account.

**Fair play**

- Log each game as its seed plus every action with its game time. Tested 2026-12-31 on
  five 12-day bot games: replaying the log gave exactly the same end state, in about 20 ms,
  from about 7 KB. So the server can recompute a score and never has to trust one.
- Ranked games get their seed from the server, so nobody can shop for a lucky one.
- Replay proves the moves were legal, not that a person made them. For that, also log the
  real time of each action, touch/mouse/keyboard, game speed and whether watch mode ran.
  Flag odd games for a look; do not ban automatically.

**Device information**

- Per session: web/iOS/Android, OS and browser family, app version, rough screen size,
  touch or not, language, country. The browser can lie about most of this, so it is a hint,
  never proof.
- No fingerprinting and no full IP kept: a keyed hash for 30 days is enough for limits.
- Children play this. Rules for children's data (COPPA, GDPR) can cover even a lasting id,
  so check them, and write a privacy note, before collecting anything.

## Later

- **Upgrades on each room.** Same shape as the elevator kinds (`ELEVATORS` in
  `src/sim/defs.ts`): one level per room, bought from its inspector ("Upgrade · $X"),
  priced at half the build cost, one effect in one line, no extra running cost,
  permanent. Introduce one room type at a time, after elevator upgrades have settled.
- **Wear and repairs**, together with the Fix It mini game.
- **Ground rent**, together with the second plot.
- **A bank loan** for when cash goes below zero. Today cash can go negative and nothing
  switches off; building is simply refused until it recovers.
- **The other five mini games**: Lunch Line, Fix It, Window Shine, Moving Day, Critic's
  Tour.
- **City contracts, skybridges, tenant stories.**
- **iOS and Android wrappers.**

## Known gaps

- Money still piles up from about ten days after topping out (about $148k a day with
  nothing left to buy once the Sky elevator is in). Running costs slow it; only more
  things to buy stop it. The second plot is the real fix.

- The design canvas's rules board is out of date against the code.
- Not yet tested on a real phone by us, or by ear for sound.
