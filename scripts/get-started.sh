#!/bin/bash

# Minimal Agentic Core - Getting Started Script
# This script helps you get up and running quickly

set -e

echo ""
echo "╔════════════════════════════════════════════════════════════╗"
echo "║   Minimal Agentic Core - Getting Started                  ║"
echo "╚════════════════════════════════════════════════════════════╝"
echo ""

# Check if .env exists
if [ ! -f .env ]; then
    echo "⚠️  No .env file found."

    if [ -f .env.example ]; then
        echo "📝 Copying .env.example to .env..."
        cp .env.example .env
        echo "✓ Created .env file"
        echo ""
        echo "⚡ IMPORTANT: Edit .env and add your OPENAI_API_KEY"
        echo "   OPENAI_API_KEY=sk-your-api-key-here"
        echo ""
        read -p "Press Enter after you've added your API key..."
    else
        echo "❌ No .env.example found either."
        echo "Please create a .env file with:"
        echo "   OPENAI_API_KEY=sk-your-api-key-here"
        exit 1
    fi
fi

# Check for OPENAI_API_KEY
source .env
if [ -z "$OPENAI_API_KEY" ]; then
    echo "❌ OPENAI_API_KEY not set in .env file"
    echo "Please edit .env and add your API key:"
    echo "   OPENAI_API_KEY=sk-your-api-key-here"
    exit 1
fi

echo "✓ OPENAI_API_KEY is set"
echo ""

# Check if node_modules exists
if [ ! -d node_modules ]; then
    echo "📦 Installing dependencies..."
    npm install
    echo "✓ Dependencies installed"
    echo ""
else
    echo "✓ Dependencies already installed"
    echo ""
fi

# Run verification
echo "🔍 Verifying setup..."
echo ""
npm run verify

echo ""
echo "╔════════════════════════════════════════════════════════════╗"
echo "║   Setup Complete! 🎉                                       ║"
echo "╚════════════════════════════════════════════════════════════╝"
echo ""
echo "You can now run the workflow using:"
echo ""
echo "  1. Start Mastra Dev Server (Recommended):"
echo "     npm run dev"
echo "     Then open: http://localhost:4111/workflows"
echo ""
echo "  2. Run Test Script:"
echo "     npx tsx src/test-workflow.ts"
echo ""
echo "  3. CLI Interface:"
echo "     npm run workflow:test -- --event '{\"type\":\"simple_question\",\"body\":\"Status?\"}'"
echo ""
echo "Happy coding! 🚀"
echo ""
