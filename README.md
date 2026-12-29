# LyriBotix 🎶🤖

**LyriBotix** is a genuinely personalized, AI-driven music recommendation engine. It uses a custom-built, 9-algorithm Machine Learning pipeline to analyze user behavior, chat interactions, and listening history, offering uniquely tailored music experiences.

**Created by:** Ishan Chowdhury & Team

---

## ✨ Features

- **Algorithmic Music DNA:** Generates an 8-dimensional behavioral footprint based on how you interact with music (listening depth, exploration appetite, artist loyalty, etc.).
- **Bayesian Taste Profile:** Uses a Beta-Binomial inference model with temporal decay to accurately score your affinity for genres, artists, and moods.
- **Context-Aware Recommendations:** Utilizes Thompson Sampling and Cosine Similarity to balance discovering new songs vs. playing your favorites.
- **Smart Chat & AI Integration:** Uses TF-IDF extraction to pull real preference signals from your conversations with the built-in AI assistant.
- **Advanced Mood Correlation:** Maps music to a 27-state psychological mood taxonomy, seamlessly matching your feelings to perfect tracks.

---

## 📂 Project Structure

```
LyriBotix/
│
├── backend/                  # Python FastAPI Backend
│   ├── app/                  # Main application code (routes, services, schemas)
│   ├── docs/                 # Documentation (ALGORITHM.md)
│   ├── ml/                   # Custom Machine Learning engine (9 algorithms from scratch)
│   ├── scripts/              # Utility and migration scripts
│   ├── .env                  # Backend environment variables
│   ├── main.py               # Application entry point
│   └── requirements.txt      # Python dependencies
│
└── frontend/                 # React Frontend (Vite)
    ├── public/               # Static assets
    ├── src/                  # React components, contexts, and views
    ├── .env                  # Frontend environment variables
    ├── index.html            # Main HTML template
    ├── package.json          # Node.js dependencies and scripts
    └── vite.config.js        # Vite configuration
```

---

## 🔑 Required APIs

To run LyriBotix, you will need API keys for the following services:

1. **MongoDB Atlas** (Database)
   - Setup a cluster at [MongoDB Atlas](https://cloud.mongodb.com/).
   - Required for storing user profiles, chat history, and the Music DNA.
2. **Google Gemini API** (AI Assistant & NLP)
   - Get your key from [Google AI Studio](https://aistudio.google.com/app/apikey).
   - Used for chat interactions and intent detection.
3. **JioSaavn Music Stream** (Music Source)
   - Zero API key setup required — directly streams high-resolution Bollywood, Punjabi, and Global audio catalog.

---

## 🚀 Getting Started

### 1. Clone the Repository

```bash
git clone https://github.com/VijayLabKit/LyriBotix.git
cd LyriBotix
```

### 2. Backend Setup

Open a terminal and navigate to the `backend/` directory:

```bash
cd backend

# Create a virtual environment
python -m venv venv
# Activate the virtual environment
# On Windows:
venv\Scripts\activate
# On Mac/Linux:
source venv/bin/activate

# Install dependencies
pip install -r requirements.txt
```

**Configure Backend Environment Variables:**
Create a `.env` file in the `backend/` directory based on the following template:
```env
DEBUG=true
FRONTEND_URL=http://localhost:5173

MONGODB_URI=mongodb+srv://<user>:<password>@cluster0.mongodb.net/lyribotix?retryWrites=true&w=majority
DB_NAME=lyribotix

JWT_SECRET=generate_a_secure_random_string_here
JWT_ALGORITHM=HS256
JWT_EXPIRE_MINUTES=10080

GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-2.5-flash
GEMINI_TIMEOUT=15

# JioSaavn public music API — no API key required
SAAVN_API_BASE=https://www.jiosaavn.com/api.php
SAAVN_TIMEOUT=12

# Rate limits (requests per 60s window)
RATE_LIMIT_CHAT=30
RATE_LIMIT_LOGIN=10
RATE_LIMIT_GLOBAL=120
```

**Start the Backend Server:**
```bash
uvicorn app.main:app --reload --port 8000
```

### 3. Frontend Setup

Open a new terminal and navigate to the `frontend/` directory:

```bash
cd frontend

# Install dependencies
npm install
```

**Configure Frontend Environment Variables:**
Create a `.env` file in the `frontend/` directory with the following content:
```env
VITE_API_URL=http://localhost:8000
```

**Start the Frontend Development Server:**
```bash
npm run dev
```

### 4. Access the App

Open your browser and navigate to `http://localhost:5173`. Enjoy the personalized music experience!
