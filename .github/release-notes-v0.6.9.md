# ApkStart v0.6.9 (bản cập nhật của fork)

Dựa trên ApkStart 0.6.7 của RoutineMiku. Bản này sửa việc cài game dạng nhiều APK, ví dụ Clash of Clans tải từ APKMirror.

## Cài đặt

1. Tải `ApkStart-v0.6.9-win64-portable.zip` (Windows 10/11 x64), giải nén, chạy `ApkStart.exe`.
2. Mở **Settings → Runtime → Set up automatically** để tải khoảng 1,4 GB môi trường Android (chỉ cần làm lần đầu).
3. Kéo thả nguyên file `.apkm` / `.apks` / `.xapk` / `.apk` vào cửa sổ ApkStart.

## Mới trong 0.6.9

- Nhận đúng game màn hình ngang. Trước đây ApkStart dùng sai bảng mã hướng màn hình của Android, nên game khai báo `landscape` có thể bị xoay 90°.
- Nếu đã cài game bằng 0.6.8, hãy cài lại file game một lần để cập nhật hướng màn hình.

## Đã sửa từ 0.6.8

- Nhận file `.apkm` khi kéo thả, chọn file và mở bằng dòng lệnh. Kéo thả nay cũng nhận `.apks` và `.xapk`.
- Nhận ra gói nhiều APK dù file bị đổi đuôi thành `.apk`.
- Chọn đúng `base.apk`. Trước đây app lấy APK đầu tiên đọc được, nên có thể sai tên, icon và màn hình khởi động.
- Đọc kiến trúc CPU từ mọi APK trong gói, để chuyển sang môi trường hỗ trợ ARM trước khi cài.
- Bỏ các APK trùng tên trong file `.apks`, vốn làm Android từ chối cài.
- Khi app phải tự cài lại game (đổi môi trường, xoay màn hình, mất dữ liệu), gói nhiều APK được cài đủ các phần. Trước đây bước này luôn lỗi.
- Thử lại khi mất kết nối adb giữa chừng lúc cài gói nhiều APK.
- Báo rõ lý do khi game chỉ có `armeabi-v7a` hoặc khi chỉ cài riêng `base.apk`.

## Giới hạn

- Chưa chạy thử với Clash of Clans 19.32.21 trên máy Windows thật.
- Bản này không vượt qua cơ chế chặn giả lập của game. Nếu game cài được nhưng tự thoát, hãy xuất báo cáo chẩn đoán trong phần Cài đặt.
- Nếu cập nhật trong app lên bản mới hơn của dự án gốc, các sửa đổi này có thể mất.
