# MindFlow

Ứng dụng vẽ sơ đồ tư duy chạy trên trình duyệt. Mỗi sơ đồ có thể lưu thành một file trong Google Drive và mở lại bằng một link riêng.

- **Tạo bản của riêng bạn và kết nối Google Drive:** đọc [hướng dẫn từng bước](https://mindflow-github.vercel.app/huong-dan-drive.html).
- **Nhiều người dùng chung một trang, mỗi người lưu vào Drive của mình:** đọc [hướng dẫn dùng chung](https://mindflow-github.vercel.app/huong-dan-dung-chung.html).
- **Chạy trên máy Windows** (cần Python 3): `run-server.cmd 3001`, rồi mở `http://localhost:3001`.

Bản sao (fork) phải thay Client ID trong [`js/drive_config.js`](js/drive_config.js) bằng mã của bạn. Không bao giờ đưa Client Secret vào kho mã này.
