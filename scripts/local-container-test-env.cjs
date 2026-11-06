function localContainerTestEnvironment(directory) {
  return {
    PATH: "/usr/bin:/bin",
    HOME: directory,
    XDG_CONFIG_HOME: directory,
    XDG_RUNTIME_DIR: directory,
    DOCKER_CONFIG: directory,
    DOCKER_HOST: "unix:///var/run/docker.sock",
    DOCKER_CONTEXT: "",
    TESTCONTAINERS_HOST_OVERRIDE: "127.0.0.1",
    TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE: "/var/run/docker.sock",
    TESTCONTAINERS_RYUK_DISABLED: "true",
    TESTCONTAINERS_REUSE_ENABLE: "false",
    FIREGUARD_DB_INTEGRATION: "1",
    FIREGUARD_TEST_ISOLATED: "1",
    CHECKPOINT_DISABLE: "1",
  };
}

module.exports = { localContainerTestEnvironment };
