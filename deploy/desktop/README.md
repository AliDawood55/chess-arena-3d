# Laptop and LAN multiplayer
Use a clean Git export in WSL. Requires Docker with Compose v2, npm network access, OpenSSL, Python, curl, the existing Royal Arena LAN 1.3.2 images and deployment, local test CA and Windows localhost forwarding. Reserve 127.0.0.1:8447 and the 172.31.85.0/24 Docker subnet. The LAN PostgreSQL database is shared, so account and gameplay changes persist. No migrations or new database ports. Never expose this setup publicly.

Add https://localhost:8447/api/v1/auth/social/google/callback to the existing Web OAuth client, keeping previous redirect URIs. Use the same Google project as the Android client. The Web code exchange needs that Web client's secret. Never paste it into chat, Git, or a command line.

Run bash deploy/desktop/start.sh google for the first setup. The prompt hides input. Desktop files in ~/.local/share/royal-arena-desktop include a private web.env and a localhost certificate signed by the LAN test CA. The secret is visible to Docker administrators. Do not share this folder. The optional start command reuses the saved configuration or runs without Google when no secret is configured. Use status or stop for this project alone. Run the LAN deployment first.

Open https://localhost:8447 on the laptop. Keep the phone on the existing LAN app. Choose different users and Casual 5+3 on both. Verify both players see e4 and e5. A localhost invite URL cannot be opened from the phone. For manual rollback stop this project. The LAN app remains on the original service.
