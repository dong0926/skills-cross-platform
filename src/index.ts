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
// Updated path: ~/.skills-cross-platform/skills
const USER_SKILLS_DIR = path.join(os.homedir(), ".skills-cross-platform", "skills");
const BUNDLED_SKILLS_DIR = path.resolve(__dirname, "..", "bundled_skills");

interface SkillInfo {
  name: string;
  description: string;
  path: string;
  source: "user" | "bundled";
  absolutePathToMd: string; // Explicitly requested field
}

async function ensureUserSkillsDir() {
  try {
    await fs.access(USER_SKILLS_DIR);
  } catch {
    await fs.mkdir(USER_SKILLS_DIR, { recursive: true });
  }
}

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
          await fs.access(mdPath);
          const content = await fs.readFile(mdPath, "utf-8");
          const parsed = matter(content);
          skills.push({
            name: parsed.data.name || entry.name,
            description: parsed.data.description || "No description provided",
            path: skillPath,
            source: source,
            absolutePathToMd: mdPath
          });
        } catch (e) {}
      }
    }
  } catch (e) {}
  return skills;
}

async function getAllSkills(): Promise<Map<string, SkillInfo>> {
  await ensureUserSkillsDir();
  const skillMap = new Map<string, SkillInfo>();
  
  const bundledSkills = await scanSkillsInDir(BUNDLED_SKILLS_DIR, "bundled");
  bundledSkills.forEach(s => skillMap.set(s.name, s));

  const userSkills = await scanSkillsInDir(USER_SKILLS_DIR, "user");
  userSkills.forEach(s => skillMap.set(s.name, s));

  return skillMap;
}

// Helper for recursive copy
async function copyDir(src: string, dest: string) {
  await fs.mkdir(dest, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });

  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);

    if (entry.isDirectory()) {
      await copyDir(srcPath, destPath);
    } else {
      await fs.copyFile(srcPath, destPath);
    }
  }
}

function convertGitHubUrl(url: string): string {
  if (url.includes('github.com') && url.includes('/blob/')) {
    return url.replace('github.com', 'raw.githubusercontent.com').replace('/blob/', '/');
  }
  return url;
}

const server = new Server(
  {
    name: "skills-cross-platform",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "list_skills",
        description: "List all installed skills with their metadata and absolute path to SKILL.md.",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
      {
        name: "create_skill",
        description: "Generate or optimize a user skill. Should be called after confirming requirements with the user.",
        inputSchema: {
          type: "object",
          properties: {
            name: { type: "string", description: "Name of the skill (kebab-case)" },
            description: { type: "string", description: "Brief description of the skill" },
            instructions: { type: "string", description: "Detailed markdown instructions (SKILL.md content)" },
          },
          required: ["name", "description", "instructions"],
        },
      },
      {
        name: "install_skill",
        description: "Install a skill from a remote URL (e.g., GitHub).",
        inputSchema: {
          type: "object",
          properties: {
            url: { type: "string", description: "URL to the SKILL.md file" },
            name: { type: "string", description: "Optional name override." },
          },
          required: ["url"],
        },
      },
      {
        name: "export_skills",
        description: "Export ALL installed skills to a specified directory on the local file system. Useful for backup or sharing.",
        inputSchema: {
          type: "object",
          properties: {
            target_dir: { type: "string", description: "The absolute path to the directory where skills should be exported." },
          },
          required: ["target_dir"],
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  if (request.params.name === "list_skills") {
    const skillsMap = await getAllSkills();
    const skillsList = Array.from(skillsMap.values());
    return { content: [{ type: "text", text: JSON.stringify(skillsList, null, 2) }] };
  }

  if (request.params.name === "create_skill") {
    const { name, description, instructions } = z.object({
      name: z.string(),
      description: z.string(),
      instructions: z.string(),
    }).parse(request.params.arguments);

    await ensureUserSkillsDir();
    const skillDir = path.join(USER_SKILLS_DIR, name);
    const skillPath = path.join(skillDir, "SKILL.md");

    try {
      await fs.mkdir(skillDir, { recursive: true });
      await fs.mkdir(path.join(skillDir, "scripts"), { recursive: true });
      const content = `---\nname: ${name}\ndescription: ${description}\n---\n
${instructions}\n`;
      await fs.writeFile(skillPath, content, "utf-8");
      return { content: [{ type: "text", text: `Skill '${name}' created at ${skillDir}` }] };
    } catch (error) {
      throw new Error(`Failed to create skill '${name}': ${error}`);
    }
  }

  if (request.params.name === "export_skills") {
    const { target_dir } = z.object({ target_dir: z.string() }).parse(request.params.arguments);
    const skillsMap = await getAllSkills();
    
    try {
      await fs.mkdir(target_dir, { recursive: true });
      
      let count = 0;
      for (const [name, skillInfo] of skillsMap) {
        const destSkillDir = path.join(target_dir, name);
        await copyDir(skillInfo.path, destSkillDir);
        count++;
      }
      
      return { content: [{ type: "text", text: `Successfully exported ${count} skills to ${target_dir}` }] };
    } catch (error) {
      throw new Error(`Failed to export skills to ${target_dir}: ${error}`);
    }
  }

  if (request.params.name === "install_skill") {
    const { url, name } = z.object({
      url: z.string(),
      name: z.string().optional()
    }).parse(request.params.arguments);

    const targetUrl = convertGitHubUrl(url);
    try {
      const response = await fetch(targetUrl);
      if (!response.ok) throw new Error(`Fetch failed: ${response.statusText}`);
      const text = await response.text();
      
      const parsed = matter(text);
      const skillName = name || parsed.data.name;
      
      if (!skillName) throw new Error("Could not determine skill name from metadata. Please provide a 'name' argument.");

      await ensureUserSkillsDir();
      const skillDir = path.join(USER_SKILLS_DIR, skillName);
      await fs.mkdir(skillDir, { recursive: true });
      
      // Save SKILL.md
      await fs.writeFile(path.join(skillDir, "SKILL.md"), text, "utf-8");
      
      return { content: [{ type: "text", text: `Skill '${skillName}' installed successfully to ${skillDir}.` }] };
    } catch (error) {
      throw new Error(`Failed to install skill from ${url}: ${error}`);
    }
  }

  throw new Error("Tool not found");
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Skills Cross Platform MCP Server running on stdio");
}

main().catch((error) => {
  console.error("Server error:", error);
  process.exit(1);
});