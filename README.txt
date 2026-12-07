Same Computer Chess — local and online chess
=======================================

RUN LOCALLY
-----------
Install Node.js 22 or newer, open a terminal in this folder, and run:

    npm start

Then visit http://localhost:8080. The same Node process serves the site and
its online-game API. No package install or API key is required.

PUBLISH WITH RENDER (FREE STARTER SETUP)
---------------------------------------
This folder is the deployable app. Put the CONTENTS of this folder at the root
of a GitHub repository (including render.yaml), then:

1. Create a free account at https://render.com and connect that GitHub repo.
2. In Render, choose New > Blueprint and select the repo. Render reads
   render.yaml, which configures the Node web service, start command, free plan,
   and /healthz check. If you choose Web Service instead, use build command
   `npm install`, start command `npm start`, and health check path `/healthz`.
3. Wait for the service to report Live. Render provides an HTTPS URL such as
   https://same-computer-chess.onrender.com; share that URL with your players.
   A custom domain can be attached later in Render's service settings.

The site and multiplayer API share one public Node service. Players on different
networks connect through that HTTPS URL. Online moves currently synchronize by
same-origin HTTP polling (roughly every 900 ms); this app does not use WebSocket,
so no WebSocket-specific configuration is required. The host terminates HTTPS
and forwards requests to Node over its internal HTTP connection. No secret
environment variables are required.

FREE HOSTING LIMITS AND DATA
----------------------------
Render's free web services can spin down after 15 minutes without inbound
traffic; waking the service can take about a minute. Active matchmaking and
game screens poll the server, which keeps it receiving traffic, but Render may
restart a free service at any time. This app currently keeps queues, sessions,
and live games in server memory. A restart clears them, so free hosting is best
for trying out the public site. For more dependable games, choose an always-on
paid web-service plan. Persistent storage would require a separate follow-up
change; no database is configured in this version.

Player profiles, statistics, and board settings remain in each visitor's
browser local storage. The server does not receive or store them. Browser
storage is isolated by website origin: profiles from a prior localhost or
file:// address do not automatically appear at the new public HTTPS address.
To copy your existing data in the same browser, open the old site and run this
in the browser developer console:

    copy(localStorage.getItem('gambit-grain-v1'))

Then open the new HTTPS site and run these two console commands:

    localStorage.setItem('gambit-grain-v1', prompt('Paste your chess data'))
    location.reload()

This migrates local profiles, statistics, and board preferences. Each visitor
creates their own profiles in their own browser; profiles are not shared between
people or synced to the server.

CHESS/ONLINE NOTES
------------------
Both online players must use the same public URL. The server validates whose
turn it is and each submitted move. Invitation links contain a random room ID;
they do not expose a player's session token. Online match results update the
winning visitor's local profile and both players' local match counts in their
respective browsers.
