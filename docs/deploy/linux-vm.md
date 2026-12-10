# Deploy Weavz on a Linux virtual machine

Use the same Docker Compose setup on a DigitalOcean Droplet, Hetzner Cloud server, AWS EC2 instance, or another Linux VM. This guide assumes one host, a DNS name, and SSH access.

1. Install Docker Engine and the Compose plugin using your distribution's instructions. Clone Weavz with a read-only GitHub credential if the repo is private.
2. Follow the [Compose quickstart](../../README.md#quickstart-with-docker-compose). Set `PUBLIC_URL` and `BETTER_AUTH_URL` to your chosen HTTPS origin. Keep `APP_PORT=3000` bound to loopback.
3. Point DNS at the VM and run your HTTPS reverse proxy on the host. With Caddy, an example configuration is:

   ```caddy
   weavz.example.com {
       reverse_proxy 127.0.0.1:3000
   }
   ```

4. Restrict inbound traffic to SSH and the reverse proxy. Keep PostgreSQL, Valkey, and RustFS on the Compose network. Configure [sign-in](../../DEPLOYMENT.md#sign-in-on-a-public-origin) before inviting users.
5. Check `https://weavz.example.com/health` and repeat the [core workflow](../../DEPLOYMENT.md#verify-the-core-workflow) in a disposable workspace. Back up PostgreSQL, the object store, and the encryption key, then verify a restore before the first upgrade.

The DigitalOcean App Platform deploy badge requires a public source repository. The VM instructions work with a private checkout and preserve the Compose service layout. [Docker Compose in production](https://docs.docker.com/compose/how-tos/production/) · [DigitalOcean deploy button](https://docs.digitalocean.com/products/app-platform/how-to/add-deploy-do-button/)
