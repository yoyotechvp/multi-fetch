import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// Get __dirname equivalent in ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Create a simple HTTP server
const server = http.createServer((req, res) => {
  if (req.url === '/test-file.bin') {
    // Create a 10MB test file if it doesn't exist
    const testFile = path.join(__dirname, 'test-file.bin');
    
    if (!fs.existsSync(testFile)) {
      // Create 10MB file
      const buffer = Buffer.alloc(10 * 1024 * 1024, 'x');
      fs.writeFileSync(testFile, buffer);
    }
    
    // Get file stats
    const stats = fs.statSync(testFile);
    const fileSize = stats.size;
    
    // Handle range requests
    const range = req.headers.range;
    if (range) {
      const parts = range.replace(/bytes=/, "").split("-");
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
      
      const chunkSize = end - start + 1;
      const file = fs.createReadStream(testFile, { start, end });
      
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': 'application/octet-stream'
      });
      
      file.pipe(res);
    } else {
      // Regular request
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Content-Type': 'application/octet-stream'
      });
      
      fs.createReadStream(testFile).pipe(res);
    }
  } else {
    res.writeHead(404);
    res.end('Not Found');
  }
});

const PORT = 3001;
server.listen(PORT, () => {
  console.log(`Test server running at http://localhost:${PORT}/`);
  console.log(`Test file: http://localhost:${PORT}/test-file.bin`);
});
