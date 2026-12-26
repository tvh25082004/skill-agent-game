## ApkStart v0.6.10 (bản cập nhật của fork)

Dựa trên ApkStart 0.6.7 của RoutineMiku. Bản này giữ nguyên các sửa đổi cài game dạng nhiều APK (ví dụ game tải từ APKMirror ở dạng `.apkm` / `.apks` / `.xapk`). **Không có thay đổi về cách nhận diện hay cài đặt game so với 0.6.9** — 0.6.10 chủ yếu là bản được CI kiểm chứng và bổ sung kiểm thử tự động.

### Cài đặt
1. Tải `ApkStart-v0.6.10-win64-portable.zip` (Windows 10/11 x64), giải nén, chạy `ApkStart.exe`.
2. Mở **Settings → Runtime → Set up automatically** để tải khoảng 1,4 GB môi trường Android (chỉ cần làm lần đầu).
3. Kéo thả nguyên file `.apkm` / `.apks` / `.xapk` / `.apk` vào cửa sổ ApkStart.

### Mới trong 0.6.10
- Bản dựng được xác minh trên GitHub Actions `windows-latest`: `npm ci` → `npm test` → `npm run pack` chạy sạch, tạo ra `ApkStart.exe` hợp lệ.
- Kiểm thử GUI thật trên runner Windows: ứng dụng khởi động, giao diện render đúng (hiển thị phiên bản, mã QR, trang Settings), thoát sạch (exit 0).
- Thêm workflow kiểm thử tự động (`smoke-e2e.yml`): bên cạnh GUI còn dựng một APK hợp lệ tự tạo rồi dùng chính `Installer` của ApkStart cài + chạy trên Android Emulator x86_64 (API 30) để kiểm tra luồng parse → install → launch.
- Sửa cổng adb server khi chạy trong môi trường CI (không ảnh hưởng người dùng Windows thông thường).

### Đã có từ 0.6.9 / 0.6.8 (vẫn giữ)
- Nhận đúng game màn hình ngang (trước 0.6.9 dùng sai bảng mã hướng màn hình nên game khai báo `landscape` có thể bị xoay 90°). Nếu bạn đã cài game bằng 0.6.8, hãy cài lại file game một lần.
- Nhận file `.apkm` khi kéo thả / chọn mở / dòng lệnh; kéo thả nhận cả `.apks` và `.xapk`.
- Nhận gói nhiều APK ngay cả khi file bị đổi đuôi thành `.apk`; chọn đúng `base.apk`; đọc kiến trúc CPU từ mọi APK trong gói; bỏ các APK trùng tên; cài đủ các phần khi phải tự cài lại; thử lại khi mất kết nối adb giữa chừng.

### Giới hạn (nói rõ)
- Chưa chạy thử với Clash of Clans 19.32.21 trên **máy Windows vật lý**. Bản dựng và GUI được xác minh trên runner `windows-latest` của GitHub (nhân Windows NT, tương thích Win10/11 x64), không phải trên một máy Windows 11 desktop thật.
- **Bản này KHÔNG vượt qua cơ chế chặn giả lập / chống giả mạo của game.** Nếu game cài được nhưng tự thoát ngay (ví dụ do game tự phát hiện môi trường giả lập), đó là cơ chế bảo vệ của chính game; hãy xuất báo cáo chẩn đoán trong phần Settings.
- Nếu cập nhật trong app lên bản mới hơn của dự án gốc, các sửa đổi của fork có thể bị ghi đè.
