# NixOS module: `services.flowerpot`.
#
#   imports = [ flowerpot.nixosModules.default ];
#   services.flowerpot.enable = true;
#
# Runs the packaged server (backend + bundled frontend + pinned embedding model) as a hardened systemd service.
# The SQLite database lives in /var/lib/flowerpot. Put it behind a reverse proxy for TLS (see README).
{ self }:
{
  config,
  lib,
  pkgs,
  ...
}:
let
  cfg = config.services.flowerpot;
  inherit (lib)
    mkEnableOption
    mkOption
    mkIf
    types
    ;
  # SocketAddr syntax: IPv6 addresses need brackets.
  host = if lib.hasInfix ":" cfg.address then "[${cfg.address}]" else cfg.address;
in
{
  options.services.flowerpot = {
    enable = mkEnableOption "Flowerpot, a doodly multiplayer retrospective board";

    package = mkOption {
      type = types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
      defaultText = lib.literalExpression "flowerpot.packages.\${pkgs.stdenv.hostPlatform.system}.default";
      description = "The Flowerpot package (server with the bundled frontend and model).";
    };

    address = mkOption {
      type = types.str;
      default = "127.0.0.1";
      example = "0.0.0.0";
      description = ''
        Address to listen on. The default only accepts local connections (use a reverse proxy);
        use `0.0.0.0` / `::` to serve directly on the network.
      '';
    };

    port = mkOption {
      type = types.port;
      default = 3001;
      description = "Port to listen on.";
    };

    openFirewall = mkOption {
      type = types.bool;
      default = false;
      description = "Open {option}`services.flowerpot.port` in the firewall.";
    };

    allowedOrigins = mkOption {
      type = types.listOf types.str;
      default = [ ];
      example = [ "https://retro.example.com" ];
      description = ''
        Extra browser origins allowed to open the WebSocket. Same-origin pages are always allowed, so this is only
        needed when a reverse proxy rewrites the `Host` header.
      '';
    };

    embedder = mkOption {
      type = types.enum [
        "minilm"
        "auto"
        "hash"
      ];
      default = "minilm";
      description = ''
        Sentence embedder for plant genomes. `minilm` uses the model bundled with the package (fails if it can't
        load), `auto` falls back to `hash` if it can't, `hash` is a light offline fallback.
      '';
    };

    logLevel = mkOption {
      type = types.str;
      default = "info";
      example = "flowerpot_backend=debug,info";
      description = "`RUST_LOG` filter.";
    };

    environment = mkOption {
      type = types.attrsOf types.str;
      default = { };
      description = "Extra environment variables for the service (override anything above).";
    };
  };

  config = mkIf cfg.enable {
    systemd.services.flowerpot = {
      description = "Flowerpot retrospective board";
      wantedBy = [ "multi-user.target" ];
      after = [ "network.target" ];

      environment = {
        FLOWERPOT_ADDR = "${host}:${toString cfg.port}";
        FLOWERPOT_DB = "/var/lib/flowerpot/flowerpot.db";
        FLOWERPOT_EMBEDDER = cfg.embedder;
        RUST_LOG = cfg.logLevel;
      }
      // lib.optionalAttrs (cfg.allowedOrigins != [ ]) {
        FLOWERPOT_ALLOWED_ORIGINS = lib.concatStringsSep "," cfg.allowedOrigins;
      }
      // cfg.environment;

      serviceConfig = {
        ExecStart = lib.getExe cfg.package;
        Restart = "on-failure";
        RestartSec = 2;

        DynamicUser = true;
        StateDirectory = "flowerpot";
        WorkingDirectory = "/var/lib/flowerpot";

        # Ports below 1024 need the capability; nothing else does.
        AmbientCapabilities = lib.optionals (cfg.port < 1024) [ "CAP_NET_BIND_SERVICE" ];
        CapabilityBoundingSet = lib.optionals (cfg.port < 1024) [ "CAP_NET_BIND_SERVICE" ];

        NoNewPrivileges = true;
        PrivateTmp = true;
        PrivateDevices = true;
        ProtectSystem = "strict";
        ProtectHome = true;
        ProtectClock = true;
        ProtectHostname = true;
        ProtectKernelLogs = true;
        ProtectKernelModules = true;
        ProtectKernelTunables = true;
        ProtectControlGroups = true;
        ProtectProc = "invisible";
        RestrictAddressFamilies = [
          "AF_INET"
          "AF_INET6"
          "AF_UNIX"
        ];
        RestrictNamespaces = true;
        RestrictRealtime = true;
        RestrictSUIDSGID = true;
        LockPersonality = true;
        SystemCallArchitectures = "native";
        SystemCallFilter = [
          "@system-service"
          "~@privileged"
        ];
        UMask = "0077";
      };
    };

    networking.firewall.allowedTCPPorts = mkIf cfg.openFirewall [ cfg.port ];
  };
}
