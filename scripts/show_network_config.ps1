# Display Laptop A LAN IPv4 addresses and SanketCare single-URL network endpoints
$ips = Get-NetIPAddress -AddressFamily IPv4 | Where-Object {
    $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" -and $_.InterfaceAlias -notlike "*Loopback*"
}
Write-Host "`nSanketCare Network Configuration (Laptop A):" -ForegroundColor Cyan
foreach ($ip in $ips) {
    Write-Host "  [$($ip.InterfaceAlias)] IP: $($ip.IPAddress)"
    Write-Host "     Unified App + API/WS Proxy: http://$($ip.IPAddress):5173"
    Write-Host "     Proxy Health Check:         http://$($ip.IPAddress):5173/health/ready"
    Write-Host "     Direct Backend:             http://$($ip.IPAddress):8000/health/ready"
}
Write-Host "`nNote: Browser camera/mic (getUserMedia) requires HTTPS on non-localhost IPs." -ForegroundColor Yellow
Write-Host "Recommended: cloudflared tunnel --url http://localhost:5173 (single HTTPS/WSS URL)."
Write-Host "See docs/TWO_LAPTOP_SETUP.md and docs/NETWORK_CONFIGURATION.md.`n"
