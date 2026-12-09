{
  description = "Flowerpot: a doodly multiplayer retrospective board (React + Rust/axum + SQLite)";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forAllSystems (
        pkgs:
        let
          inherit (pkgs) lib;
          fs = lib.fileset;
          version = "0.1.0";

          # all-MiniLM-L6-v2, pinned to an exact Hugging Face revision so the packaged server never
          # downloads anything at runtime. Laid out as <dir>/all-MiniLM-L6-v2/<file>, which is what
          # FLOWERPOT_MODEL_DIR expects (the backend skips the download when the files already exist).
          modelRev = "1110a243fdf4706b3f48f1d95db1a4f5529b4d41";
          modelFile =
            name: hash:
            pkgs.fetchurl {
              url = "https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/${modelRev}/${name}";
              inherit hash;
            };
          model = pkgs.linkFarm "all-MiniLM-L6-v2" {
            "all-MiniLM-L6-v2/config.json" =
              modelFile "config.json" "sha256-lT+cDUY0hrEKaHHML9WfIjsscBhPSYFefvvKtdiQi0E=";
            "all-MiniLM-L6-v2/tokenizer.json" =
              modelFile "tokenizer.json" "sha256-vlDDYo8r9bteOn8XsfdGEbJWGjon7qsF5aow9BFXIDc=";
            "all-MiniLM-L6-v2/model.safetensors" =
              modelFile "model.safetensors" "sha256-U6pRFy0ULInZASzOFa5NbMDKaJWJURQ3nKy0+rEo2ds=";
          };

          frontend = pkgs.buildNpmPackage {
            pname = "flowerpot-frontend";
            inherit version;
            src = fs.toSource {
              root = ./frontend;
              fileset = fs.unions [
                ./frontend/package.json
                ./frontend/package-lock.json
                ./frontend/index.html
                ./frontend/tsconfig.json
                ./frontend/vite.config.ts
                ./frontend/eslint.config.js
                ./frontend/src
              ];
            };
            # Update after changing package-lock.json: nix run nixpkgs#prefetch-npm-deps frontend/package-lock.json
            npmDepsHash = "sha256-aJcJP3GZT7hlVS3kpNmf87tFv5EN2/XI3WYqwO2xy14=";
            installPhase = ''
              runHook preInstall
              cp -r dist $out
              runHook postInstall
            '';
          };

          backend = pkgs.rustPlatform.buildRustPackage {
            pname = "flowerpot-backend";
            inherit version;
            src = fs.toSource {
              root = ./backend;
              fileset = fs.unions [
                ./backend/Cargo.toml
                ./backend/Cargo.lock
                ./backend/rustfmt.toml
                ./backend/src
                ./backend/tests
              ];
            };
            cargoLock.lockFile = ./backend/Cargo.lock;
            # nixpkgs makes these -sys crates link system libraries instead of vendored copies:
            # aws-lc-sys (rustls via ureq), onig_sys (tokenizers' regex engine), libsqlite3-sys.
            nativeBuildInputs = [ pkgs.pkg-config ];
            buildInputs = [
              pkgs.aws-lc
              pkgs.oniguruma
              pkgs.sqlite
            ];
            # Tests use the hash embedder, a temp SQLite file and a loopback port: all sandbox-safe.
            # The real-model test skips itself when the model isn't available (no network in the sandbox).
            meta.mainProgram = "flowerpot-backend";
          };

          flowerpot = pkgs.symlinkJoin {
            name = "flowerpot-${version}";
            paths = [ backend ];
            nativeBuildInputs = [ pkgs.makeWrapper ];
            # Defaults only: every variable can still be overridden from the environment.
            postBuild = ''
              wrapProgram $out/bin/flowerpot-backend \
                --set-default FLOWERPOT_STATIC_DIR ${frontend} \
                --set-default FLOWERPOT_MODEL_DIR ${model} \
                --set-default FLOWERPOT_EMBEDDER minilm
              ln -s $out/bin/flowerpot-backend $out/bin/flowerpot
            '';
            passthru = { inherit backend frontend model; };
            meta = {
              description = "Flowerpot retro board server (serves the bundled frontend)";
              mainProgram = "flowerpot";
            };
          };
        in
        {
          inherit
            flowerpot
            backend
            frontend
            model
            ;
          default = flowerpot;
        }
      );

      # NixOS service: `imports = [ flowerpot.nixosModules.default ]; services.flowerpot.enable = true;`
      nixosModules = {
        flowerpot = import ./nix/module.nix { inherit self; };
        default = self.nixosModules.flowerpot;
      };

      apps = forAllSystems (pkgs: {
        default = {
          type = "app";
          program = "${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/bin/flowerpot";
          meta.description = "Run the Flowerpot server";
        };
      });

      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell {
          packages = with pkgs; [
            cargo
            rustc
            clippy
            rustfmt
            rust-analyzer
            nodejs
            just
            prefetch-npm-deps
          ];
          RUST_SRC_PATH = "${pkgs.rustPlatform.rustLibSrc}";
        };
      });

      formatter = forAllSystems (pkgs: pkgs.nixfmt);
    };
}
