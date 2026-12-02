module.exports = {
  apps: [
    {
      name: 'clipper',
      script: './server.mjs',
      node_args: ['--use-env-proxy']
    },
    {
      name: 'clipper-distro',
      script: './distributor/server.mjs',
      node_args: ['--use-env-proxy']
    }
  ]
};
