import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import boundaries from "eslint-plugin-boundaries";
import tsParser from "@typescript-eslint/parser";

// Import rules between the zones of src/ (AGENTS.md, Structure): an entry point may use a feature only through its
// index.ts or server.ts, a feature never uses another one except for the pairs at the end of this list.
const structure = {
  "elements": [
    {
      "type": "src:app",
      "pattern": "src/app/**"
    },
    {
      "type": "src:worker",
      "pattern": "src/worker/**"
    },
    {
      "type": "src:cli",
      "pattern": "src/cli/**"
    },
    {
      "type": "src:i18n",
      "pattern": "src/i18n/**"
    },
    {
      "type": "src:features",
      "pattern": "src/features/*",
      "capture": [
        "feature"
      ]
    },
    {
      "type": "src:platform",
      "pattern": "src/platform/**"
    },
    {
      "type": "src:components",
      "pattern": "src/components/**"
    },
    {
      "type": "src:lib",
      "pattern": "src/lib/**"
    }
  ],
  "files": [
    {
      "pattern": "src/features/*/index.ts",
      "category": "entry"
    },
    {
      "pattern": "src/features/*/server.ts",
      "category": "entry"
    }
  ],
  "policies": [
    {
      "from": {
        "element": {
          "type": "src:app"
        }
      },
      "allow": {
        "to": {
          "element": {
            "types": [
              "src:app",
              "src:worker",
              "src:cli",
              "src:i18n",
              "src:platform",
              "src:components",
              "src:lib"
            ]
          }
        }
      }
    },
    {
      "from": {
        "element": {
          "type": "src:app"
        }
      },
      "allow": {
        "to": {
          "element": {
            "type": "src:features"
          },
          "file": {
            "categories": "entry"
          }
        }
      }
    },
    {
      "from": {
        "element": {
          "type": "src:worker"
        }
      },
      "allow": {
        "to": {
          "element": {
            "types": [
              "src:worker",
              "src:cli",
              "src:i18n",
              "src:platform",
              "src:components",
              "src:lib"
            ]
          }
        }
      }
    },
    {
      "from": {
        "element": {
          "type": "src:worker"
        }
      },
      "allow": {
        "to": {
          "element": {
            "type": "src:features"
          },
          "file": {
            "categories": "entry"
          }
        }
      }
    },
    {
      "from": {
        "element": {
          "type": "src:cli"
        }
      },
      "allow": {
        "to": {
          "element": {
            "types": [
              "src:cli",
              "src:i18n",
              "src:platform",
              "src:components",
              "src:lib"
            ]
          }
        }
      }
    },
    {
      "from": {
        "element": {
          "type": "src:cli"
        }
      },
      "allow": {
        "to": {
          "element": {
            "type": "src:features"
          },
          "file": {
            "categories": "entry"
          }
        }
      }
    },
    {
      "from": {
        "element": {
          "type": "src:i18n"
        }
      },
      "allow": {
        "to": {
          "element": {
            "types": [
              "src:i18n",
              "src:platform",
              "src:components",
              "src:lib"
            ]
          }
        }
      }
    },
    {
      "from": {
        "element": {
          "type": "src:i18n"
        }
      },
      "allow": {
        "to": {
          "element": {
            "type": "src:features"
          },
          "file": {
            "categories": "entry"
          }
        }
      }
    },
    {
      "from": {
        "element": {
          "type": "src:features"
        }
      },
      "allow": {
        "to": {
          "element": {
            "type": "src:features",
            "captured": {
              "feature": "{{ from.element.captured.feature }}"
            }
          }
        }
      }
    },
    {
      "from": {
        "element": {
          "type": "src:features"
        }
      },
      "allow": {
        "to": {
          "element": {
            "types": [
              "src:platform",
              "src:components",
              "src:lib"
            ]
          }
        }
      }
    },
    {
      "from": {
        "element": {
          "type": "src:platform"
        }
      },
      "allow": {
        "to": {
          "element": {
            "types": [
              "src:platform",
              "src:components",
              "src:lib"
            ]
          }
        }
      }
    },
    {
      "from": {
        "element": {
          "type": "src:components"
        }
      },
      "allow": {
        "to": {
          "element": {
            "types": [
              "src:components",
              "src:lib"
            ]
          }
        }
      }
    },
    {
      "from": {
        "element": {
          "type": "src:lib"
        }
      },
      "allow": {
        "to": {
          "element": {
            "types": [
              "src:lib"
            ]
          }
        }
      }
    },
    {
      "from": {
        "element": {
          "type": "src:features",
          "captured": {
            "feature": "score-report"
          }
        }
      },
      "allow": {
        "to": {
          "element": {
            "type": "src:features",
            "captured": {
              "feature": "answers"
            }
          },
          "file": {
            "categories": "entry"
          }
        }
      }
    },
    {
      "from": {
        "element": {
          "type": "src:features",
          "captured": {
            "feature": "score-report"
          }
        }
      },
      "allow": {
        "to": {
          "element": {
            "type": "src:features",
            "captured": {
              "feature": "site-audit"
            }
          },
          "file": {
            "categories": "entry"
          }
        }
      }
    },
    {
      "from": {
        "element": {
          "type": "src:features",
          "captured": {
            "feature": "cycles"
          }
        }
      },
      "allow": {
        "to": {
          "element": {
            "type": "src:features",
            "captured": {
              "feature": "score-report"
            }
          },
          "file": {
            "categories": "entry"
          }
        }
      }
    },
    {
      "from": {
        "element": {
          "type": "src:features",
          "captured": {
            "feature": "cycles"
          }
        }
      },
      "allow": {
        "to": {
          "element": {
            "type": "src:features",
            "captured": {
              "feature": "site-audit"
            }
          },
          "file": {
            "categories": "entry"
          }
        }
      }
    }
  ]
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
  files: ["src/**/*.{ts,tsx,js,jsx,mjs,cjs}"],
  languageOptions: { parser: tsParser },
  plugins: { boundaries },
  settings: {
    "import/resolver": { typescript: { project: "./tsconfig.json" } },
    // Match from the project root, so a nested root keeps its own elements.
    "boundaries/elements": structure.elements.map((element) => ({ ...element, partialMatch: false })),
    "boundaries/files": structure.files,
  },
  rules: {
    "boundaries/dependencies": [2, { default: "disallow", policies: structure.policies }],
  },
},
  // Synced from the design system: it imports the app's own language action by design.
  { files: ["src/components/locale-switcher.tsx"], rules: { "boundaries/dependencies": "off" } },
  globalIgnores([".*/**", "out/**", "build/**", "dist/**", "next-env.d.ts"]),
]);

export default eslintConfig;
