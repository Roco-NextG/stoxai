# Aplica sobre public/index.html los cambios de cuenta, roles y gestion de usuarios.
# Uso (desde la raiz del proyecto):  powershell -ExecutionPolicy Bypass -File .\aplicar_index.ps1
# Otra ruta:                          ... -File .\aplicar_index.ps1 -Path "C:\ruta\index.html"
# 1) Comprueba que cada trozo a reemplazar aparece UNA SOLA VEZ; si no, no toca nada.
# 2) Hace copia de seguridad (index.html.bak_roles, junto al original).  3) Aplica y muestra el resultado.
param([string]$Path = ".\public\index.html")
$ErrorActionPreference = 'Stop'

# Los textos llevan los caracteres no ASCII como {U+00F3} para que el script se pueda
# guardar en cualquier codificacion; aqui se convierten de nuevo.
function Decodificar([string]$s) {
  $r = [regex]::Replace($s, '\{U\+([0-9A-Fa-f]{4,6})\}', {
    param($m) [char]::ConvertFromUtf32([Convert]::ToInt32($m.Groups[1].Value, 16))
  })
  return $r.Replace("`r`n", "`n")
}

$old1 = @'
  .dp-fk-chip{cursor:pointer;transition:all 150ms ease-out;}
  .dp-fk-chip.active{background:var(--geze-blau);color:var(--white);border-color:var(--geze-blau);}
  .dp-fk-chip.dp-fk-chip-error{border-color:var(--danger);color:var(--danger);}
</style>
</head>
<body>

<header>
  <div class="logo-area">
'@
$new1 = @'
  .dp-fk-chip{cursor:pointer;transition:all 150ms ease-out;}
  .dp-fk-chip.active{background:var(--geze-blau);color:var(--white);border-color:var(--geze-blau);}
  .dp-fk-chip.dp-fk-chip-error{border-color:var(--danger);color:var(--danger);}

  /* Cuenta y usuarios */
  .sidepanel-cuenta{border-top:1px solid rgba(255,255,255,0.12);padding:14px 16px;color:var(--white);}
  .cuenta-nombre{font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
  .cuenta-rol{font-size:10px;text-transform:uppercase;letter-spacing:0.07em;color:var(--geze-gelb);margin:2px 0 10px;}
  .cuenta-acciones{display:flex;flex-direction:column;gap:4px;}
  .cuenta-btn{background:none;border:0.5px solid rgba(255,255,255,0.25);color:rgba(255,255,255,0.8);font-family:'Inter',sans-serif;font-size:11px;padding:6px 8px;border-radius:4px;cursor:pointer;text-align:left;white-space:nowrap;}
  .cuenta-btn:hover{color:var(--white);border-color:var(--geze-gelb);}
  .sidepanel.collapsed .sidepanel-cuenta{display:none !important;}
  .usuarios-alta{display:grid;grid-template-columns:1fr 160px 1fr auto;gap:8px;}
  @media (max-width:800px){.usuarios-alta{grid-template-columns:1fr;}}
  .usr-acciones{display:flex;gap:6px;flex-wrap:wrap;}
  .usr-inactivo{color:var(--danger);font-weight:500;}
  .usr-activo{color:var(--success);font-weight:500;}
</style>
</head>
<body>
<script>
// Ayuda visual por rol: oculta acciones que el rol no puede usar.
// La proteccion real esta en la edge function (netlify/edge-functions/auth.ts).
(function () {
  var rol = window.STOX_ROLE;
  if (!rol) return; // sin edge function (desarrollo local): no se oculta nada
  var soloUser = [
    "openModal('add-stock')", 'openEditStock(', "openModal('add-equipo')", 'openEditEquipo(', 'registrarCal(',
    'nuevaTarjeta(', 'guardarCambiosTarjeta(', 'toggleTarjetaLabel(', 'openImport('
  ];
  var soloAdmin = [
    'openDeleteStock(', 'submitDeleteStock', 'eliminarEquipo(',
    "openModal('add-software')", 'openEditSoftware(', 'eliminarSoftware(',
    "openModal('add-banco')", 'openEditBancoModal(', 'openEditBancoModalById(', 'deleteBancoActual(', 'deleteBancoById(',
    "openModal('add-setup')", 'openEditSetupModal(', 'openEditSetupModalById(', 'deleteSetupActual(', 'deleteSetupById(',
    "openModal('add-paso')", 'openEditPasoModal(', 'deletePaso(', "openModal('add-setup-sw')", 'deleteSetupSwItem(',
    'triggerFotoUpload(', 'deleteFotoBanco(', 'triggerDocUpload(', 'deleteDocBanco(', 'deleteDocSetup(',
    'uploadFotoPasoTrigger(', 'deleteFotoPaso(',
    'openManageEtiquetasModal(', 'openAddColumnaModal(', 'openEditColumnaModal(', 'eliminarColumna(', 'eliminarTarjetaActual(',
    'openNoticiaConfigModal(', 'abrirEditorNoticia(', 'editarNoticiaActual(', 'eliminarNoticiaActual(',
    'agregarPersonaCumple(', 'eliminarPersonaCumple(', 'oficinaGuardarPuesto(', 'oficinaGuardarKeywords('
  ];
  var ocultar = [];
  if (rol !== 'admin') ocultar = ocultar.concat(soloAdmin);
  if (rol === 'guest') ocultar = ocultar.concat(soloUser);
  var sel = ocultar.map(function (h) { return '[onclick*="' + h + '"]'; });
  if (rol !== 'admin') sel.push('#oficina-tab-gestion-btn');
  if (rol === 'guest') sel.push('#enchufes-key-card', '#enchufes-controls', '#enchufes-change-key-btn');
  if (!sel.length) return;
  var st = document.createElement('style');
  st.textContent = sel.join(',') + '{display:none !important;}';
  document.head.appendChild(st);
})();
</script>

<header>
  <div class="logo-area">
'@

$old2 = @'
        <span class="sidepanel-item-initial">O</span>
        <span class="sidepanel-item-label">Office</span>
      </div>
    </nav>
  </aside>
  <div class="content-area">
    <div class="content-toolbar">
'@
$new2 = @'
        <span class="sidepanel-item-initial">O</span>
        <span class="sidepanel-item-label">Office</span>
      </div>
      <div class="sidepanel-item" id="tab-usuarios" onclick="showPanel('usuarios')" style="display:none">
        <span class="sidepanel-item-initial">U</span>
        <span class="sidepanel-item-label">Usuarios</span>
      </div>
    </nav>
    <div class="sidepanel-cuenta" id="sidepanel-cuenta" style="display:none">
      <div class="cuenta-nombre" id="cuenta-nombre"></div>
      <div class="cuenta-rol" id="cuenta-rol"></div>
      <div class="cuenta-acciones">
        <button type="button" class="cuenta-btn" id="cuenta-btn-password" onclick="cuentaAbrirPassword()">Cambiar contrase{U+00F1}a</button>
        <button type="button" class="cuenta-btn" onclick="cuentaSalir()">Salir</button>
      </div>
    </div>
  </aside>
  <div class="content-area">
    <div class="content-toolbar">
'@

$old3 = @'
          </div>
        </div>
      </div>
      <button class="btn-secondary" onclick="enchufesChangeKey()">Cambiar clave API</button>
    </div>
  </div>
  <!-- OFICINA PANEL -->
  <div class="panel-section" id="panel-oficina">
    <div class="section-header">
'@
$new3 = @'
          </div>
        </div>
      </div>
      <button class="btn-secondary" id="enchufes-change-key-btn" onclick="enchufesChangeKey()">Cambiar clave API</button>
    </div>
  </div>
  <!-- USUARIOS PANEL (solo admin; la proteccion real esta en la edge function) -->
  <div class="panel-section" id="panel-usuarios">
    <div class="section-header">
      <div class="section-title-group">
        <div class="frame-accent"><div class="fl"></div><div class="fl"></div></div>
        <span class="section-title">Usuarios</span>
      </div>
      <button class="btn-secondary" onclick="usuariosCargar()">{U+21BB} Actualizar</button>
    </div>

    <div class="table-card" style="padding:20px;">
      <div class="form-label" style="margin-bottom:10px;">Nueva cuenta</div>
      <div class="usuarios-alta">
        <input class="form-input" id="usr-nuevo-usuario" placeholder="Usuario" autocomplete="off" autocapitalize="none" spellcheck="false">
        <select class="form-input" id="usr-nuevo-rol">
          <option value="guest">guest (solo ver)</option>
          <option value="user" selected>user</option>
        </select>
        <input class="form-input" id="usr-nuevo-password" type="password" placeholder="Contrase{U+00F1}a inicial (m{U+00ED}n. 10)" autocomplete="new-password">
        <button class="btn-primary" onclick="usuariosCrear()">Crear</button>
      </div>
      <div style="font-size:11px;color:var(--sec-2);margin-top:6px;">Usuario de 3 a 32 caracteres: letras, n{U+00FA}meros, guion, punto o guion bajo. Desactivar o borrar una cuenta no cierra su sesi{U+00F3}n abierta hasta que caduque (24 h).</div>
    </div>

    <div class="table-card">
      <table>
        <thead><tr><th>Usuario</th><th>Rol</th><th>Estado</th><th>Creado</th><th>Acciones</th></tr></thead>
        <tbody id="usuarios-tbody"><tr><td colspan="5" style="padding:16px;color:var(--sec-2);">Cargando...</td></tr></tbody>
      </table>
    </div>
  </div>

  <!-- OFICINA PANEL -->
  <div class="panel-section" id="panel-oficina">
    <div class="section-header">
'@

$old4 = @'
var enchufesGetKey = function() { return localStorage.getItem(ENCHUFES_KEY_STORAGE); };
var enchufesSetKey = function(k) { localStorage.setItem(ENCHUFES_KEY_STORAGE, k); };
var enchufesClearKey = function() { localStorage.removeItem(ENCHUFES_KEY_STORAGE); };

function enchufesRenderKeyState() {
  var hasKey = !!enchufesGetKey();
  document.getElementById('enchufes-key-card').style.display = hasKey ? 'none' : 'block';
  document.getElementById('enchufes-controls').style.display = hasKey ? 'block' : 'none';
}

function enchufesSaveKey() {
'@
$new4 = @'
var enchufesGetKey = function() { return localStorage.getItem(ENCHUFES_KEY_STORAGE); };
var enchufesSetKey = function(k) { localStorage.setItem(ENCHUFES_KEY_STORAGE, k); };
var enchufesClearKey = function() { localStorage.removeItem(ENCHUFES_KEY_STORAGE); };
// Clave inyectada por la edge function de Netlify tras el login; en local no existe
var enchufesInjectedKey = function() {
  return (typeof window.STOX_FANS_KEY === 'string' && window.STOX_FANS_KEY.trim()) ? window.STOX_FANS_KEY.trim() : null;
};

function enchufesRenderKeyState() {
  var injected = enchufesInjectedKey();
  if (injected && enchufesGetKey() !== injected) enchufesSetKey(injected);
  var hasKey = !!enchufesGetKey();
  document.getElementById('enchufes-key-card').style.display = (hasKey || injected) ? 'none' : 'block';
  document.getElementById('enchufes-controls').style.display = hasKey ? 'block' : 'none';
  document.getElementById('enchufes-change-key-btn').style.display = injected ? 'none' : '';
}

function enchufesSaveKey() {
'@

$old5 = @'
  if (name === 'oficina') {
    oficinaInit();
  }
}

// Tarea 3: abrir tool relacionada desde Setup
'@
$new5 = @'
  if (name === 'oficina') {
    oficinaInit();
  }
  if (name === 'usuarios') {
    usuariosCargar();
  }
}

// Tarea 3: abrir tool relacionada desde Setup
'@

$old6 = @'
    </div>
  </div>
</div>
</body>
</html>
'@
$new6 = @'
    </div>
  </div>
</div>

<!-- MODAL CAMBIAR CONTRASE{U+00D1}A PROPIA -->
<div class="modal-overlay" id="modal-cuenta-password">
  <div class="modal">
    <div class="modal-title">{U+1F511} Cambiar contrase{U+00F1}a</div>
    <div class="modal-sub">M{U+00ED}nimo 10 caracteres</div>
    <div class="modal-body">
      <div class="form-group"><div class="form-label">Contrase{U+00F1}a actual</div><input class="form-input" type="password" id="cuenta-pw-actual" autocomplete="current-password"></div>
      <div class="form-group"><div class="form-label">Nueva contrase{U+00F1}a</div><input class="form-input" type="password" id="cuenta-pw-nueva" autocomplete="new-password"></div>
      <div class="form-group"><div class="form-label">Repite la nueva</div><input class="form-input" type="password" id="cuenta-pw-repite" autocomplete="new-password"></div>
    </div>
    <div class="modal-actions">
      <button class="btn-secondary" onclick="closeModal('cuenta-password')">Cancelar</button>
      <button class="btn-primary" onclick="cuentaGuardarPassword()">Guardar</button>
    </div>
  </div>
</div>

<!-- MODAL RESTABLECER CONTRASE{U+00D1}A (admin) -->
<div class="modal-overlay" id="modal-usr-reset">
  <div class="modal">
    <div class="modal-title">{U+1F511} Restablecer contrase{U+00F1}a</div>
    <div class="modal-sub" id="usr-reset-sub"></div>
    <div class="modal-body">
      <div class="form-group"><div class="form-label">Nueva contrase{U+00F1}a (m{U+00ED}n. 10)</div><input class="form-input" type="password" id="usr-reset-password" autocomplete="new-password"></div>
    </div>
    <div class="modal-actions">
      <button class="btn-secondary" onclick="closeModal('usr-reset')">Cancelar</button>
      <button class="btn-primary" onclick="usuariosGuardarReset()">Guardar</button>
    </div>
  </div>
</div>

<script>
// ===== Cuenta, roles y gestion de usuarios =====
(function () {
  var rol = window.STOX_ROLE;
  var usuario = window.STOX_USER;

  // Sesion caducada -> login; rol insuficiente -> aviso. No consume el cuerpo de la respuesta.
  if (rol && window.fetch) {
    var fetchOriginal = window.fetch.bind(window);
    window.fetch = function (recurso, opciones) {
      return fetchOriginal(recurso, opciones).then(function (r) {
        var url = typeof recurso === 'string' ? recurso : (recurso && recurso.url) || '';
        var esApi = url.indexOf('/api/') === 0 || url.indexOf(location.origin + '/api/') === 0;
        if (esApi && url.indexOf('/api/login') === -1) {
          if (r.status === 401) location.href = '/login';
          else if (r.status === 403 && typeof showToast === 'function') showToast('Sin permiso para esta acci{U+00F3}n');
        }
        return r;
      });
    };
  }

  if (!rol) return;

  document.getElementById('sidepanel-cuenta').style.display = '';
  document.getElementById('cuenta-nombre').textContent = usuario || '';
  document.getElementById('cuenta-rol').textContent = rol;
  // El admin cambia su contrase{U+00F1}a en ADMIN_CREDENTIALS; el kiosko no tiene contrase{U+00F1}a.
  if (rol === 'admin' || usuario === 'kiosko') document.getElementById('cuenta-btn-password').style.display = 'none';
  if (rol === 'admin') document.getElementById('tab-usuarios').style.display = '';

  if (rol === 'guest') {
    // Mover tarjetas del kanban no esta permitido a guest
    window.kanbanDragStart = function (e) { if (e && e.preventDefault) e.preventDefault(); };
    var fans = document.getElementById('panel-enchufes');
    if (fans) {
      var aviso = document.createElement('div');
      aviso.className = 'table-card';
      aviso.style.cssText = 'padding:16px 20px;font-size:12px;color:var(--sec-2);';
      aviso.textContent = 'Tu cuenta es de solo lectura: puedes ver el estado, pero no encender ni apagar ventiladores.';
      fans.appendChild(aviso);
    }
  }
})();

function cuentaSalir() {
  fetch('/api/logout', { method: 'POST', credentials: 'same-origin' })
    .catch(function () {})
    .then(function () { location.href = '/login'; });
}

function cuentaAbrirPassword() {
  ['cuenta-pw-actual', 'cuenta-pw-nueva', 'cuenta-pw-repite'].forEach(function (id) { document.getElementById(id).value = ''; });
  openModal('cuenta-password');
}

function cuentaApi(url, cuerpo) {
  return fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo)
  }).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (d) {
      if (!r.ok) throw new Error(d.error || ('Error ' + r.status));
      return d;
    });
  });
}

function cuentaGuardarPassword() {
  var actual = document.getElementById('cuenta-pw-actual').value;
  var nueva = document.getElementById('cuenta-pw-nueva').value;
  var repite = document.getElementById('cuenta-pw-repite').value;
  if (nueva !== repite) { showToast('Las contrase{U+00F1}as nuevas no coinciden'); return; }
  if (nueva.length < 10) { showToast('La nueva contrase{U+00F1}a debe tener al menos 10 caracteres'); return; }
  cuentaApi('/api/cambiar-password', { actual: actual, nueva: nueva })
    .then(function () { closeModal('cuenta-password'); showToast('Contrase{U+00F1}a cambiada'); })
    .catch(function (e) { showToast(e.message); });
}

// --- Panel Usuarios (solo admin) ---
var usuariosLista = [];
var usuariosResetObjetivo = null;

function usrEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function usuariosCargar() {
  if (window.STOX_ROLE !== 'admin') return;
  var tbody = document.getElementById('usuarios-tbody');
  fetch('/api/usuarios', { credentials: 'same-origin' })
    .then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || 'Error'); return d; }); })
    .then(function (d) {
      usuariosLista = d.usuarios || [];
      var html = '<tr><td><strong>' + usrEsc(d.admin) + '</strong></td><td>admin</td><td><span class="usr-activo">activo</span></td>' +
        '<td style="color:var(--sec-2);">variable ADMIN_CREDENTIALS</td><td style="color:var(--sec-2);">{U+2014}</td></tr>';
      usuariosLista.forEach(function (u, i) {
        var activo = u.activo !== false;
        html += '<tr>' +
          '<td>' + usrEsc(u.usuario) + '</td>' +
          '<td><select class="form-input" style="padding:5px 8px;font-size:12px;" onchange="usuariosCambiarRol(' + i + ', this.value)">' +
            '<option value="guest"' + (u.rol === 'guest' ? ' selected' : '') + '>guest</option>' +
            '<option value="user"' + (u.rol === 'user' ? ' selected' : '') + '>user</option>' +
          '</select></td>' +
          '<td><span class="' + (activo ? 'usr-activo' : 'usr-inactivo') + '">' + (activo ? 'activo' : 'desactivado') + '</span></td>' +
          '<td style="font-size:12px;color:var(--sec-2);">' + usrEsc(u.creado ? u.creado.slice(0, 10) : '') + (u.creado_por ? ' {U+00B7} ' + usrEsc(u.creado_por) : '') + '</td>' +
          '<td><div class="usr-acciones">' +
            '<button class="btn-edit-sm" onclick="usuariosAbrirReset(' + i + ')">Restablecer contrase{U+00F1}a</button>' +
            '<button class="btn-edit-sm" onclick="usuariosCambiarActivo(' + i + ')">' + (activo ? 'Desactivar' : 'Activar') + '</button>' +
            '<button class="btn-danger-sm" onclick="usuariosBorrar(' + i + ')">Borrar</button>' +
          '</div></td>' +
        '</tr>';
      });
      tbody.innerHTML = html;
    })
    .catch(function (e) {
      tbody.innerHTML = '<tr><td colspan="5" style="padding:16px;color:var(--danger);">' + usrEsc(e.message) + '</td></tr>';
    });
}

function usuariosCrear() {
  var u = document.getElementById('usr-nuevo-usuario').value.trim().toLowerCase();
  var r = document.getElementById('usr-nuevo-rol').value;
  var p = document.getElementById('usr-nuevo-password').value;
  if (!/^[a-z0-9._-]{3,32}$/.test(u)) { showToast('Usuario no v{U+00E1}lido (3-32: letras, n{U+00FA}meros, - . _)'); return; }
  if (p.length < 10) { showToast('La contrase{U+00F1}a debe tener al menos 10 caracteres'); return; }
  cuentaApi('/api/usuarios-crear', { usuario: u, rol: r, password: p })
    .then(function () {
      document.getElementById('usr-nuevo-usuario').value = '';
      document.getElementById('usr-nuevo-password').value = '';
      showToast('Cuenta creada: ' + u);
      usuariosCargar();
    })
    .catch(function (e) { showToast(e.message); });
}

function usuariosEditar(cuerpo, mensaje) {
  return cuentaApi('/api/usuarios-editar', cuerpo)
    .then(function () { showToast(mensaje); usuariosCargar(); })
    .catch(function (e) { showToast(e.message); usuariosCargar(); });
}

function usuariosCambiarRol(i, rol) {
  var u = usuariosLista[i];
  if (u) usuariosEditar({ usuario: u.usuario, rol: rol }, 'Rol de ' + u.usuario + ': ' + rol);
}

function usuariosCambiarActivo(i) {
  var u = usuariosLista[i];
  if (!u) return;
  var activo = u.activo === false;
  usuariosEditar({ usuario: u.usuario, activo: activo }, u.usuario + (activo ? ' activado' : ' desactivado (su sesi{U+00F3}n abierta dura hasta que caduque)'));
}

function usuariosAbrirReset(i) {
  var u = usuariosLista[i];
  if (!u) return;
  usuariosResetObjetivo = u.usuario;
  document.getElementById('usr-reset-sub').textContent = 'Cuenta: ' + u.usuario;
  document.getElementById('usr-reset-password').value = '';
  openModal('usr-reset');
}

function usuariosGuardarReset() {
  var p = document.getElementById('usr-reset-password').value;
  if (p.length < 10) { showToast('La contrase{U+00F1}a debe tener al menos 10 caracteres'); return; }
  var u = usuariosResetObjetivo;
  closeModal('usr-reset');
  usuariosEditar({ usuario: u, password: p }, 'Contrase{U+00F1}a restablecida para ' + u);
}

function usuariosBorrar(i) {
  var u = usuariosLista[i];
  if (!u) return;
  openConfirmModal('{U+1F5D1}{U+FE0F} Borrar cuenta', 'Se borrar{U+00E1} la cuenta "' + u.usuario + '". Su sesi{U+00F3}n abierta seguir{U+00E1} v{U+00E1}lida hasta que caduque (24 h).', function () {
    cuentaApi('/api/usuarios-borrar', { usuario: u.usuario })
      .then(function () { showToast('Cuenta borrada: ' + u.usuario); usuariosCargar(); })
      .catch(function (e) { showToast(e.message); });
  });
}
</script>
</body>
</html>
'@

$bloques = @(
  @{ Nombre = 'CSS de cuenta/usuarios + script de roles (cabecera y <body>)'; Old = $old1; New = $new1 },
  @{ Nombre = 'Menu lateral: entrada Usuarios + caja de cuenta'; Old = $old2; New = $new2 },
  @{ Nombre = 'Panel Usuarios (HTML) + id del boton de clave API de Fans'; Old = $old3; New = $new3 },
  @{ Nombre = 'JS de Fans: clave inyectada por Netlify'; Old = $old4; New = $new4 },
  @{ Nombre = 'showPanel: cargar usuarios'; Old = $old5; New = $new5 },
  @{ Nombre = 'Modales + JS de cuenta y gestion de usuarios (final del archivo)'; Old = $old6; New = $new6 }
)

if (-not (Test-Path -LiteralPath $Path)) { Write-Host "No existe: $Path" -ForegroundColor Red; exit 1 }
$archivo = (Resolve-Path -LiteralPath $Path).Path
$bytes = [IO.File]::ReadAllBytes($archivo)
$conBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
$utf8 = New-Object System.Text.UTF8Encoding($false)
if ($conBom) { $texto = $utf8.GetString($bytes, 3, $bytes.Length - 3) } else { $texto = $utf8.GetString($bytes) }
$crlf = $texto.Contains("`r`n")
$texto = $texto.Replace("`r`n", "`n")
$lineasAntes = ($texto -split "`n").Count

if ($texto.Contains('id="panel-usuarios"')) {
  Write-Host "El archivo ya contiene el panel Usuarios: parece que el cambio ya esta aplicado. No se hace nada." -ForegroundColor Yellow
  exit 0
}

Write-Host "Comprobando $archivo ..."
$errores = 0
$pos = @()
foreach ($b in $bloques) {
  $old = Decodificar $b.Old
  $veces = 0
  $primera = -1
  $i = $texto.IndexOf($old, 0, [StringComparison]::Ordinal)
  while ($i -ge 0) {
    $veces++
    if ($primera -lt 0) { $primera = $i }
    $i = $texto.IndexOf($old, $i + 1, [StringComparison]::Ordinal)
  }
  if ($veces -eq 1) {
    Write-Host ("  OK     1 coincidencia : " + $b.Nombre)
    $pos += [pscustomobject]@{ Nombre = $b.Nombre; Indice = $primera; Largo = $old.Length; Nuevo = (Decodificar $b.New) }
  } else {
    Write-Host ("  ERROR  $veces coincidencias (debe ser 1): " + $b.Nombre) -ForegroundColor Red
    $errores++
  }
}
if ($errores -gt 0) {
  Write-Host "No se ha modificado nada: tu index.html no coincide con la version esperada." -ForegroundColor Red
  exit 1
}

$orden = $pos | Sort-Object Indice
for ($k = 1; $k -lt $orden.Count; $k++) {
  if ($orden[$k - 1].Indice + $orden[$k - 1].Largo -gt $orden[$k].Indice) {
    Write-Host "Dos bloques se solapan; no se modifica nada." -ForegroundColor Red
    exit 1
  }
}

$copia = Join-Path (Split-Path -Parent $archivo) "index.html.bak_roles"
if (Test-Path -LiteralPath $copia) {
  Write-Host "Ya existe $copia : no se sobrescribe. Renombrala o muevela y vuelve a ejecutar. No se ha modificado nada." -ForegroundColor Red
  exit 1
}
Copy-Item -LiteralPath $archivo -Destination $copia
Write-Host "Copia de seguridad: $copia"

$nuevoTexto = $texto
foreach ($p in ($pos | Sort-Object Indice -Descending)) {
  $nuevoTexto = $nuevoTexto.Substring(0, $p.Indice) + $p.Nuevo + $nuevoTexto.Substring($p.Indice + $p.Largo)
}

$final = $nuevoTexto
if ($crlf) { $final = $final.Replace("`n", "`r`n") }
$salida = $utf8.GetBytes($final)
if ($conBom) { $salida = [byte[]](0xEF, 0xBB, 0xBF) + $salida }
[IO.File]::WriteAllBytes($archivo, $salida)

# Verificacion: se relee el archivo y se comprueba que cada bloque nuevo esta presente.
$bytes2 = [IO.File]::ReadAllBytes($archivo)
if ($conBom) { $t2 = $utf8.GetString($bytes2, 3, $bytes2.Length - 3) } else { $t2 = $utf8.GetString($bytes2) }
$t2 = $t2.Replace("`r`n", "`n")
$fallos = 0
Write-Host ""
Write-Host "Resultado:"
foreach ($p in ($pos | Sort-Object Indice)) {
  if ($t2.Contains($p.Nuevo)) { Write-Host ("  APLICADO  " + $p.Nombre) -ForegroundColor Green }
  else { Write-Host ("  FALLO     " + $p.Nombre) -ForegroundColor Red; $fallos++ }
}
$lineasDespues = ($t2 -split "`n").Count
Write-Host ("Lineas: $lineasAntes -> $lineasDespues (+" + ($lineasDespues - $lineasAntes) + ")")
if ($fallos -gt 0) {
  Write-Host "Algo ha fallado. Restaura la copia: Copy-Item '$copia' '$archivo' -Force" -ForegroundColor Red
  exit 1
}
Write-Host "Hecho. Para deshacer: Copy-Item '$copia' '$archivo' -Force"