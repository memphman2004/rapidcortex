# Lambda packaging (see infra/lambda-deploy-strategies.yaml):
# - ZIP_BUNDLED stacks: always copy node_modules (includes jose for auth).
# - ZIP_LAYERED stacks: SAM_LEAN_BUILD=1 skips node_modules (deps via NodeDepsLayer).
#
# CRITICAL: Never set SAM_LEAN_BUILD=0 to "disable" lean — [ -z ] treats "0" as
# non-empty and still skips node_modules. Unset the variable for ZIP_BUNDLED.
#
# When RC_LAMBDA_PATH_AWARE_LEAN=1 (full-tree deploy), lean applies only if
# ARTIFACTS_DIR is NOT under a ZIP_BUNDLED stack path substring.
#
# SAM_NODE_MODULES_HARDLINK=1 uses cp -al (same filesystem) — faster than rsync.
# Parallel rsync of a live apps/api/node_modules tree races (ENOENT / make Error 23).

# Bundled stack path markers (must stay in sync with infra/lambda-deploy-strategies.yaml).
RC_BUNDLE_PATH_RE ?= AppSamStackV2|AppSam2Stack|AppSamHospital2Stack|AppSamTransitStack|AppSamRcsStack|AppSamRealtimeStack|AppSamNg911Stack|AppSamCallAssistStack|AppSamFeaturesStack|AppSamCadStack|AppSamCadBridgeStack|AppSamCadMeshStack|AppSamQrStack|AppSamTranslateStack|AppSamAslStack|AppSamSopIntelStack|AppSamGrantsStack|AppSamGisStack|AppSamLocationStack|AppSamLoadoutStack|AppSamMilestoneStack|AppSamPhysicalSecurityStack|AppSamCommsIntelStack|AppSamNexiqIntelStack|AppSamC2cStack|AppSamRmsStack|AppSamMcpWatchStack|AppSamDeceptionStack|AppSamBillingStack

# Returns lean=1 when we should skip node_modules copy.
define RC_SHOULD_LEAN
	_lean=0; \
	if [ -n "$${RC_LAMBDA_PATH_AWARE_LEAN}" ]; then \
	  if echo "$(ARTIFACTS_DIR)" | grep -Eiq '$(RC_BUNDLE_PATH_RE)'; then \
	    _lean=0; \
	  else \
	    _lean=1; \
	  fi; \
	elif [ -n "$${SAM4_LEAN_BUILD}$${SAM_LEAN_BUILD}" ]; then \
	  _lean=1; \
	fi; \
	[ "$${_lean}" = "1" ]
endef

define RC_COPY_NODE_MODULES
	_src="$${SAM_NODE_MODULES_SRC:-node_modules}"; \
	mkdir -p "$(ARTIFACTS_DIR)/node_modules"; \
	if [ -n "$${SAM_NODE_MODULES_HARDLINK}" ]; then \
	  COPYFILE_DISABLE=1 cp -al "$${_src}/." "$(ARTIFACTS_DIR)/node_modules/"; \
	else \
	  COPYFILE_DISABLE=1 rsync -aL "$${_src}/" "$(ARTIFACTS_DIR)/node_modules/"; \
	fi
endef

.PHONY: build-function build-GrantIngestorFunction build-GrantMatcherFunction build-FieldCommandHttpFunction build-LiveAssistHttpFunction
build-function:
	mkdir -p "$(ARTIFACTS_DIR)"
	COPYFILE_DISABLE=1 cp -R dist package.json "$(ARTIFACTS_DIR)/"
	if [ -d assets ]; then COPYFILE_DISABLE=1 cp -R assets "$(ARTIFACTS_DIR)/"; fi
	if [ -d src ]; then \
	  find src -name '*.json' | while read -r f; do \
	    rel="$${f#src/}"; \
	    mkdir -p "$(ARTIFACTS_DIR)/dist/$$(dirname "$$rel")"; \
	    COPYFILE_DISABLE=1 cp "$$f" "$(ARTIFACTS_DIR)/dist/$$rel"; \
	  done; \
	fi
	if ! ($(RC_SHOULD_LEAN)); then \
	  $(RC_COPY_NODE_MODULES); \
	fi

# Grant Lambdas import rapid-cortex-shared. Lean builds omit node_modules and
# these functions have no deps layer, so always ship the package and its runtime deps.
build-GrantIngestorFunction build-GrantMatcherFunction:
	$(MAKE) build-function ARTIFACTS_DIR="$(ARTIFACTS_DIR)"
	mkdir -p "$(ARTIFACTS_DIR)/node_modules/@noble"
	rm -rf "$(ARTIFACTS_DIR)/node_modules/rapid-cortex-shared" "$(ARTIFACTS_DIR)/node_modules/zod" "$(ARTIFACTS_DIR)/node_modules/@noble/hashes"
	COPYFILE_DISABLE=1 cp -RL node_modules/rapid-cortex-shared "$(ARTIFACTS_DIR)/node_modules/rapid-cortex-shared"
	COPYFILE_DISABLE=1 cp -RL node_modules/zod "$(ARTIFACTS_DIR)/node_modules/zod"
	COPYFILE_DISABLE=1 cp -RL node_modules/@noble/hashes "$(ARTIFACTS_DIR)/node_modules/@noble/hashes"

# FieldCommandHttpFunction imports rapid-cortex-shared and rapid-cortex-security.
# Always ship these packages so lean builds don't crash with ImportModuleError.
build-FieldCommandHttpFunction:
	$(MAKE) build-function ARTIFACTS_DIR="$(ARTIFACTS_DIR)"
	mkdir -p "$(ARTIFACTS_DIR)/node_modules/@noble"
	rm -rf "$(ARTIFACTS_DIR)/node_modules/rapid-cortex-shared" "$(ARTIFACTS_DIR)/node_modules/rapid-cortex-security" "$(ARTIFACTS_DIR)/node_modules/zod" "$(ARTIFACTS_DIR)/node_modules/@noble/hashes"
	COPYFILE_DISABLE=1 cp -RL node_modules/rapid-cortex-shared "$(ARTIFACTS_DIR)/node_modules/rapid-cortex-shared"
	COPYFILE_DISABLE=1 cp -RL node_modules/rapid-cortex-security "$(ARTIFACTS_DIR)/node_modules/rapid-cortex-security"
	COPYFILE_DISABLE=1 cp -RL node_modules/zod "$(ARTIFACTS_DIR)/node_modules/zod"
	COPYFILE_DISABLE=1 cp -RL node_modules/@noble/hashes "$(ARTIFACTS_DIR)/node_modules/@noble/hashes"

# LiveAssistHttpFunction imports rapid-cortex-shared and rapid-cortex-security.
# Always ship these packages so lean builds (NodeDepsLayer) have them available,
# and as a belt-and-suspenders fallback when no layer is attached.
build-LiveAssistHttpFunction:
	$(MAKE) build-function ARTIFACTS_DIR="$(ARTIFACTS_DIR)"
	mkdir -p "$(ARTIFACTS_DIR)/node_modules/@noble"
	rm -rf "$(ARTIFACTS_DIR)/node_modules/rapid-cortex-shared" "$(ARTIFACTS_DIR)/node_modules/rapid-cortex-security" "$(ARTIFACTS_DIR)/node_modules/zod" "$(ARTIFACTS_DIR)/node_modules/@noble/hashes"
	COPYFILE_DISABLE=1 cp -RL node_modules/rapid-cortex-shared "$(ARTIFACTS_DIR)/node_modules/rapid-cortex-shared"
	COPYFILE_DISABLE=1 cp -RL node_modules/rapid-cortex-security "$(ARTIFACTS_DIR)/node_modules/rapid-cortex-security"
	COPYFILE_DISABLE=1 cp -RL node_modules/zod "$(ARTIFACTS_DIR)/node_modules/zod"
	COPYFILE_DISABLE=1 cp -RL node_modules/@noble/hashes "$(ARTIFACTS_DIR)/node_modules/@noble/hashes"

.DEFAULT:
	mkdir -p "$(ARTIFACTS_DIR)"
	COPYFILE_DISABLE=1 cp -R dist package.json "$(ARTIFACTS_DIR)/"
	if [ -d assets ]; then COPYFILE_DISABLE=1 cp -R assets "$(ARTIFACTS_DIR)/"; fi
	if [ -d src ]; then \
	  find src -name '*.json' | while read -r f; do \
	    rel="$${f#src/}"; \
	    mkdir -p "$(ARTIFACTS_DIR)/dist/$$(dirname "$$rel")"; \
	    COPYFILE_DISABLE=1 cp "$$f" "$(ARTIFACTS_DIR)/dist/$$rel"; \
	  done; \
	fi
	if ! ($(RC_SHOULD_LEAN)); then \
	  $(RC_COPY_NODE_MODULES); \
	fi
