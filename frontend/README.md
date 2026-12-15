# Wind Farm Optimizer - Frontend

An interactive web application for optimizing wind turbine placement with real-time wake visualization using the Jensen Wake Model.

## Architecture

The application consists of two parts:
1. **Frontend (this directory)** - React web interface running on `http://localhost:5173`
2. **Backend API** - Python Flask server running on `http://localhost:5001` (see `../backend/`)

```
┌─────────────────┐      HTTP      ┌──────────────────┐
│  React Frontend │ ────────────> │ Flask API Server │
│  localhost:5173 │ <──────────── │  localhost:5001  │
└─────────────────┘      JSON      └──────────────────┘
                                            │
                                            v
                                    Python Rust Solver
```

## Prerequisites

Before you begin, make sure you have:
- **Node.js** (version 16 or higher)
- **npm** (comes with Node.js)
- **Backend server running** (see `../backend/README.md`)

### Checking if Node.js is installed

```sh
node --version
npm --version
```

If you see version numbers (like `v20.x.x`), you're good to go! If not, download from [nodejs.org](https://nodejs.org/)

## Step-by-Step Setup Guide

### Step 1: Open Terminal

**On macOS:**
- Press `Cmd + Space`, type "Terminal", and press Enter
- Or find Terminal in Applications > Utilities

**On Windows:**
- Press `Win + R`, type "cmd", and press Enter
- Or search for "Command Prompt" in the Start menu

**On Linux:**
- Press `Ctrl + Alt + T`

### Step 2: Navigate to the Frontend Directory

In the terminal, type the following command (replace `/path/to/` with your actual path):

```sh
cd /path/to/WindparkOpt/frontend
```

For example, if the project is on your Desktop:
```sh
cd ~/Desktop/WindparkOpt/frontend
```

**Tip:** You can drag and drop the `frontend` folder into the terminal to auto-fill the path!

### Step 3: Install Dependencies

This step downloads all the required packages for the application. Run:

```sh
npm install
```

**What to expect:**
- This will take 1-3 minutes
- You'll see progress messages as packages are downloaded
- A `node_modules` folder will be created (this is normal and should not be deleted)
- You only need to do this once, unless dependencies change

### Step 4: Start the Development Server

**IMPORTANT:** Before starting the frontend, make sure the backend API server is running!
See `../backend/README.md` for instructions on starting the backend.

Once the backend is running, start the frontend:

```sh
npm run dev
```

**What to expect:**
```
VITE v5.4.20  ready in 199 ms

➜  Local:   http://localhost:5173/
➜  Network: http://192.168.0.x:5173/
```

**Important:** Keep BOTH terminal windows open (backend and frontend)!

### Step 5: Open the Application in Your Browser

1. Open your web browser (Chrome, Firefox, Safari, Edge, etc.)
2. Type or paste this URL in the address bar:
   ```
   http://localhost:5173/
   ```
3. Press Enter

You should now see the Wind Farm Optimizer application! 🎉

### Step 6: Using the Application

- The application displays a dark-themed interface with wind turbine controls
- You can adjust grid settings, wind parameters, and number of turbines
- Click "Optimize Placement" to run the optimization (requires backend server)
- Changes update in real-time on the screen

### Step 7: Stopping the Application

**Method 1: From the same terminal window**

1. Go back to the terminal window where the server is running
2. Press `Ctrl + C` (on both Mac and Windows)
3. You may see a message like "^C" or "Terminated"
4. The server is now stopped
5. You can close the terminal window

**Method 2: From a new terminal window**

If you closed the terminal or want to stop the server from a different terminal:

1. Open a new terminal window
2. Find the process ID (PID) of the running server:
   ```sh
   # On Mac/Linux:
   lsof -i :8080

   # On Windows (Command Prompt):
   netstat -ano | findstr :8080
   ```
3. Look for the process using port 8080 and note the PID (Process ID number)
4. Kill the process:
   ```sh
   # On Mac/Linux:
   kill -9 <PID>

   # On Windows (Command Prompt - run as Administrator):
   taskkill /PID <PID> /F
   ```

**Example on Mac/Linux:**
```sh
# Step 1: Find the process
lsof -i :8080
# Output example: node    12345 username   21u  IPv4 0x1234  TCP *:8080 (LISTEN)

# Step 2: Kill it (replace 12345 with your actual PID)
kill -9 12345
```

## Technologies Used

This project is built with:

- **Vite** - Fast build tool and development server
- **TypeScript** - Type-safe JavaScript
- **React** - UI framework
- **shadcn-ui** - Component library
- **Tailwind CSS** - Utility-first CSS framework
- **Flask API** - Local backend for optimization (see `../backend/`)

## Troubleshooting

### "Optimization failed" Error

If you see "Optimization failed" when clicking the button:
1. **Make sure the backend server is running** on `http://localhost:5001`
2. Check the backend terminal for error messages
3. Try accessing `http://localhost:5001/health` in your browser - you should see a JSON response

### Black Screen Issue

If you see a black screen when opening the application:
1. Check the browser console (F12 or right-click → Inspect → Console) for errors
2. Ensure the development server is running without errors
3. Try refreshing the page

### Port Already in Use

If port 5173 is already in use, Vite will automatically try the next available port.
If port 5001 (backend) is already in use, you'll need to:
- Stop the other application using that port
- Or modify the backend server to use a different port and update `.env` accordingly

### Common Commands

```sh
# Install dependencies
npm install

# Start development server (make sure backend is running first!)
npm run dev

# Build for production
npm run build

# Preview production build
npm run preview

# Lint code
npm run lint
```

## Configuration

The frontend is configured via environment variables in `.env`:

```
VITE_API_URL=http://localhost:5001
```

To use a different backend URL (e.g., deployed backend), update this value.
