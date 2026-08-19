
const express = require('express');
require('dotenv').config();
const bcrypt = require('bcryptjs');
const { createClient } = require('@supabase/supabase-js');
const path = require('path');
const multer = require('multer');
const session = require('express-session');
const app = express();
const PORT = 10005;

// Configuration de la connexion Supabase avec un timeout étendu à 60 secondes
const supabaseUrl = process.env.SUPABASE_URL || 'https://f2j3fpwynwn7pm43sh02oa.supabase.co';
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = createClient(supabaseUrl, supabaseKey, {
    global: {
        fetch: (url, options = {}) => {
            return fetch(url, {
                ...options,
                signal: AbortSignal.timeout(60000) // 60 secondes pour éviter le timeout sur les gros fichiers
            });
        }
    }
});

// Middleware pour analyser les données des formulaires et du JSON
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Configuration des sessions pour sécuriser les accès par rôle
app.use(session({
    secret: 'votre_cle_secrete_super_securisee',
    resave: false,
    saveUninitialized: false,
    cookie: { secure: false }
}));

// API pour vérifier la session active et renvoyer l'utilisateur connecté
app.get('/api/verifier-session', (req, res) => {
    if (req.session && req.session.utilisateur) {
        return res.json({ utilisateur: req.session.utilisateur });
    }
    res.status(401).json({ erreur: "Non connecté" });
});

// Route protégée pour l'espace artiste
app.get('/artiste.html', (req, res, next) => {
    if (req.session && req.session.utilisateur && (req.session.utilisateur.role === 'artiste' || req.session.utilisateur.role === 'admin')) {
        return next();
    }
    res.redirect('/auth.html?error=unauthorized');
});

// Servir les fichiers statiques
app.use(express.static(path.join(__dirname)));

// Route pour l'inscription
app.post('/inscription', async (req, res) => {
    const { nom, phone, role, password } = req.body;
    try {
        const hashedPassword = await bcrypt.hash(password, 10);
        const { data, error } = await supabase
            .from('utilisateurs')
            .insert([{ nom, phone, role, password: hashedPassword }])
            .select('id, nom, role, phone')
            .single();

        if (error) throw error;

        console.log("Nouvel utilisateur inscrit :", data);
        res.redirect('/auth.html?success=1');
    } catch (err) {
        console.error("Erreur lors de l'inscription :", err);
        res.status(500).send("Erreur serveur lors de l'inscription.");
    }
});

// Route pour la connexion
app.post('/login', async (req, res) => {
    const { phone, password } = req.body;
    try {
        const { data: utilisateurs, error } = await supabase
            .from('utilisateurs')
            .select('*')
            .or(`phone.eq.${phone},nom.eq.${phone}`);

        if (error) throw error;
        if (!utilisateurs || utilisateurs.length === 0) {
            return res.status(400).send("Utilisateur non trouvé.");
        }

        const utilisateur = utilisateurs[0];
        const match = await bcrypt.compare(password, utilisateur.password);

        if (!match) {
            return res.status(400).send("Mot de passe incorrect.");
        }

        req.session.utilisateur = {
            id: utilisateur.id,
            nom: utilisateur.nom,
            phone: utilisateur.phone,
            role: utilisateur.role
        };
        console.log(`Connexion réussie pour : ${utilisateur.nom} (${utilisateur.role})`);

        if (utilisateur.role === 'admin') {
            res.redirect('/admin.html');
        } else if (utilisateur.role === 'artiste') {
            res.redirect('/artiste.html');
        } else {
            res.redirect('/index.html');
        }
    } catch (err) {
        console.error("Erreur lors de la connexion :", err);
        res.status(500).send("Erreur serveur lors de la connexion.");
    }
});

// Configuration de Multer en mémoire (pour stocker temporairement le fichier reçu avant de l'envoyer sur Supabase Storage)
const upload = multer({ storage: multer.memoryStorage() });

// Route pour enregistrer le morceau et sa pochette directement sur Supabase Storage
app.post('/upload-morceau', upload.fields([
    { name: 'fichierAudio', maxCount: 1 },
    { name: 'pochette', maxCount: 1 }
]), async (req, res) => {
    const { titre, genre, prix } = req.body;
    const artisteId = req.session && req.session.utilisateur ? (req.session.utilisateur.id || req.session.utilisateur.userId) : null;

    try {
        let fichierUrl = '';
        let pochetteUrl = '';

        // Fonction pour envoyer un fichier vers le bucket 'fichiers' de Supabase
        async function uploadToSupabaseStorage(file, folder) {
            const fileName = `${folder}/${Date.now()}-${file.originalname}`;
            const { data, error } = await supabase.storage
                .from('fichiers')
                .upload(fileName, file.buffer, {
                    contentType: file.mimetype,
                    upsert: true
                });

            if (error) throw error;

            // Récupérer l'URL publique permanente
            const { data: publicUrlData } = supabase.storage
                .from('fichiers')
                .getPublicUrl(fileName);

            return publicUrlData.publicUrl;
        }

        if (req.files['fichierAudio']) {
            fichierUrl = await uploadToSupabaseStorage(req.files['fichierAudio'][0], 'audios');
        }

        if (req.files['pochette']) {
            pochetteUrl = await uploadToSupabaseStorage(req.files['pochette'][0], 'pochettes');
        }

        const { data, error } = await supabase
            .from('morceaux')
            .insert([{
                titre,
                genre,
                prix,
                fichier_url: fichierUrl,
                pochette_url: pochetteUrl,
                artiste_id: artisteId
            }])
            .select()
            .single();

        if (error) throw error;

        console.log("Nouveau morceau publié avec pochette sur Supabase Storage :", data);
        res.send(`
            <!DOCTYPE html>
            <html lang="fr">
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <title>Succès</title>
                <style>
                    body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #f4f7f6; display: flex; justify-content: center; align-items: center; height: 100vh; margin: 0; }
                    .card { background: white; padding: 30px; border-radius: 10px; box-shadow: 0 4px 15px rgba(0,0,0,0.1); text-align: center; max-width: 450px; width: 90%; }
                    h2 { color: #28a745; margin-top: 0; font-size: 1.5em; }
                    p { font-size: 1.1em; color: #333; }
                    .links { margin-top: 20px; display: flex; justify-content: center; gap: 15px; }
                    a { text-decoration: none; background: #007bff; color: white; padding: 10px 15px; border-radius: 5px; font-size: 0.95em; font-weight: bold; }
                    a:hover { background: #0056b3; }
                </style>
            </head>
            <body>
                <div class="card">
                    <h2>Succès !</h2>
                    <p>Morceau mis en ligne avec succès !</p>
                    <div class="links">
                        <a href='/artiste.html'>Publier un autre</a>
                        <a href='/index.html'>Voir le catalogue</a>
                    </div>
                </div>
            </body>
            </html>
        `);
    } catch (err) {
        console.error("Erreur lors de l'upload du morceau :", err);
        res.status(500).send("Erreur serveur lors de la mise en ligne.");
    }
});

// Route pour récupérer la liste de tous les morceaux
app.get('/api/morceaux', async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('morceaux')
            .select('*')
            .order('id', { ascending: false });

        if (error) throw error;
        res.json(data);
    } catch (err) {
        console.error("Erreur lors de la récupération des morceaux :", err);
        res.status(500).json({ error: "Erreur serveur" });
    }
});

// Route pour récupérer uniquement les morceaux de l'artiste connecté
app.get('/api/mes-morceaux', async (req, res) => {
    if (!req.session || !req.session.utilisateur) {
        return res.status(401).json({ error: "Non connecté" });
    }
    const artisteId = req.session.utilisateur.id || req.session.utilisateur.userId;
    try {
        const { data, error } = await supabase
            .from('morceaux')
            .select('*')
            .eq('artiste_id', artisteId)
            .order('id', { ascending: false });

        if (error) throw error;
        res.json(data);
    } catch (err) {
        console.error("Erreur lors de la récupération des morceaux de l'artiste :", err);
        res.status(500).json({ error: "Erreur serveur" });
    }
});

// --- API ADMINISTRATEUR ---
app.get('/api/admin/utilisateurs', async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('utilisateurs')
            .select('*')
            .order('id', { ascending: false });

        if (error) throw error;
        res.json(data);
    } catch (err) {
        console.error("Erreur récupération utilisateurs :", err);
        res.status(500).json({ error: "Erreur serveur" });
    }
});

app.delete('/api/admin/utilisateur/:id', async (req, res) => {
    const { id } = req.params;
    try {
        const { error } = await supabase
            .from('utilisateurs')
            .delete()
            .eq('id', id);

        if (error) throw error;
        res.json({ success: true, message: "Utilisateur supprimé" });
    } catch (err) {
        console.error("Erreur suppression utilisateur :", err);
        res.status(500).json({ error: "Erreur serveur" });
    }
});

app.delete('/api/admin/morceau/:id', async (req, res) => {
    const { id } = req.params;
    try {
        const { error } = await supabase
            .from('morceaux')
            .delete()
            .eq('id', id);

        if (error) throw error;
        res.json({ success: true, message: "Morceau supprimé" });
    } catch (err) {
        console.error("Erreur suppression morceau :", err);
        res.status(500).json({ error: "Erreur serveur" });
    }
});

// Lancement du serveur sur le port 10005
app.listen(PORT, () => {
    console.log(`Serveur démarré avec succès sur http://localhost:${PORT}`);
});

