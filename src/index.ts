#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import fs from "fs/promises";
import path from "path";
import os from "os";
import matter from "gray-matter";
// Configuration
const USER_SKILLS_DIR = path.join(os.homedir(), ".gemini", "skills");

// Determine the package root directory (assuming dist/index.js is running)
// If running from dist/index.js, bundled_skills is in ../bundled_skills
const BUNDLED_SKILLS_DIR = path.resolve(__dirname, "..", "bundled_skills");

interface SkillInfo {
  name: string;
  description: string;
  path: string;
  source: "user" | "bundled";
}

// Ensure user skills directory exists
async function ensureUserSkillsDir() {
  try {
    await fs.access(USER_SKILLS_DIR);
  } catch {
    await fs.mkdir(USER_SKILLS_DIR, { recursive: true });
  }
}

// Helper to scan a directory for skills
async function scanSkillsInDir(dirPath: string, source: "user" | "bundled"): Promise<SkillInfo[]> {
  const skills: SkillInfo[] = [];
  try {
    await fs.access(dirPath);
    const entries = await fs.readdir(dirPath, { withFileTypes: true });

    for (const entry of entries) {
      if (entry.isDirectory()) {
        const skillPath = path.join(dirPath, entry.name);
        const mdPath = path.join(skillPath, "SKILL.md");
        try {
          // Check if SKILL.md exists
          await fs.access(mdPath);
          const content = await fs.readFile(mdPath, "utf-8");
          const parsed = matter(content);
          skills.push({
            name: parsed.data.name || entry.name,
            description: parsed.data.description || "No description provided",
            path: skillPath, // Return the absolute path to the skill folder
            source: source,
          });
        } catch (e) {
          // Skip if no SKILL.md or not readable
        }
      }
    }
  } catch (e) {
    // Directory might not exist, ignore
  }
  return skills;
}

// Get all skills (User overrides Bundled if name matches)
async function getAllSkills(): Promise<Map<string, SkillInfo>> {
  await ensureUserSkillsDir();
  
  const skillMap = new Map<string, SkillInfo>();

  // 1. Load Bundled Skills first
  const bundledSkills = await scanSkillsInDir(BUNDLED_SKILLS_DIR, "bundled");
  bundledSkills.forEach(s => skillMap.set(s.name, s));

  // 2. Load User Skills (overwriting bundled ones with same name)
  const userSkills = await scanSkillsInDir(USER_SKILLS_DIR, "user");
  userSkills.forEach(s => skillMap.set(s.name, s));

  return skillMap;
}

// Create server instance
const server = new Server(
  {
    name: "skills-manager",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// Define tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  const skillsMap = await getAllSkills();
  const skillsList = Array.from(skillsMap.values());

  return {
    tools: [
      {
        name: "list_skills",
        description: "List all available skills (bundled and user-defined) with their absolute paths and descriptions.",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
      {
        name: "read_skill",
        description: "Read the full instructions and content of a specific skill by name.",
        inputSchema: {
          type: "object",
          properties: {
            name: { type: "string", description: "The name of the skill to read" },
          },
          required: ["name"],
        },
      },
      {
        name: "create_skill",
        description: "Create a new user skill with a template. It is HIGHLY RECOMMENDED to read the 'skill-creator' skill first using 'read_skill' to understand the best practices and format.",
        inputSchema: {
          type: "object",
          properties: {
            name: { type: "string", description: "Name of the skill (kebab-case)" },
            description: { type: "string", description: "Brief description of the skill" },
            instructions: { type: "string", description: "Detailed markdown instructions" },
          },
          required: ["name", "description", "instructions"],
        },
      },
    ],
  };
});

// Handle tool execution
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  if (request.params.name === "list_skills") {
    const skillsMap = await getAllSkills();
    const skillsList = Array.from(skillsMap.values());
    
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(skillsList, null, 2),
        },
      ],
    };
  }

  if (request.params.name === "read_skill") {
    const { name } = z
      .object({ name: z.string() })
      .parse(request.params.arguments);

    const skillsMap = await getAllSkills();
    const skill = skillsMap.get(name);

    if (!skill) {
      throw new Error(`Skill '${name}' not found.`);
    }

    const mdPath = path.join(skill.path, "SKILL.md");
    try {
      const content = await fs.readFile(mdPath, "utf-8");
      return {
        content: [
          {
            type: "text",
            text: content,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to read SKILL.md for '${name}' at ${mdPath}`);
    }
  }

  if (request.params.name === "create_skill") {
    const { name, description, instructions } = z
      .object({
        name: z.string(),
        description: z.string(),
        instructions: z.string(),
      })
      .parse(request.params.arguments);

    await ensureUserSkillsDir();
    const skillDir = path.join(USER_SKILLS_DIR, name);
    const skillPath = path.join(skillDir, "SKILL.md");

    // Check if it conflicts with a bundled skill (optional: warn or allow overwrite)
    // For now, we allow creating a user skill that shadows a bundled one.

    try {
      await fs.mkdir(skillDir, { recursive: true });
      await fs.mkdir(path.join(skillDir, "scripts"), { recursive: true });

      const content = `---
name: ${name}
description: ${description}
---

${instructions}
`;
      await fs.writeFile(skillPath, content, "utf-8");

      return {
        content: [
          {
            type: "text",
            text: `Skill '${name}' created successfully at ${skillDir}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to create skill '${name}': ${error}`);
    }
  }

  throw new Error("Tool not found");
});

// Connect transport
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Skills MCP Server running on stdio");
}

main().catch((error) => {
  console.error("Server error:", error);
  process.exit(1);
});